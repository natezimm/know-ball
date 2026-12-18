using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Domain;

namespace KnowBall.Application.Games.PassItOn;

/// <summary>A team a player spent part of their career with, as the chain shows it. <see cref="To"/> is null while they are still there.</summary>
public sealed record PassStop(string Abbreviation, string Team, int From, int? To, string? LogoUrl = null);

/// <summary>A player at one end of the chain, or one named along it.</summary>
public sealed record PassPlayer(int PlayerId, string Name, string? HeadshotUrl, int? From, int? To, IReadOnlyList<PassStop> Teams);

/// <summary>The team-season two players shared: what joins them in the chain. <see cref="Season"/> is the start year.</summary>
public sealed record PassVia(string Abbreviation, string Team, int Season, string? LogoUrl = null);

/// <param name="MaxLinks">The most names the chain may take, the end player's included.</param>
public sealed record PassPayload(PassPlayer Start, PassPlayer End, int MaxLinks);

/// <summary>One player on the shortest chain, and the team-season that joins them to the one before.</summary>
public sealed record PassStep(int PlayerId, string Name, string? HeadshotUrl, PassVia? Via);

/// <param name="Key">"start-end" by player id, so the same pair does not come round again too soon.</param>
/// <param name="Par">The fewest links that join the two.</param>
/// <param name="Path">One chain of that length, the start player first and the end player last.</param>
public sealed record PassSecret(string Key, int StartId, int EndId, int Par, IReadOnlyList<PassStep> Path);

/// <summary>
/// Pass It On: get from the start player to the end player by naming teammates, one link at a time. Each name must
/// have shared a team-season with the last player in the chain. Naming the end player finishes it; the chain may take
/// <see cref="MaxLinks"/> names, and three names that do not link lose. Par is the shortest chain, which the scheduler
/// works out with a breadth-first search over every team-season in the league and keeps in the secret.
/// </summary>
/// <param name="graphs">Keeps each league's teammate graph between requests; without one, every call builds its own.</param>
public sealed class PassItOnGame(ITriviaDb db, TeammateGraphCache? graphs = null) : IGame
{
    public const string GameSlug = "pass-it-on";
    public const int MaxLinks = 6;
    /// <summary>A daily's shortest chain is this many links...</summary>
    public const int MinPar = 3;
    /// <summary>...up to this many.</summary>
    public const int MaxPar = 4;
    /// <summary>The ends are drawn from this many of the league's best-known players.</summary>
    public const int PoolSize = 250;
    /// <summary>The middles of the two careers are at least this many seasons apart, so the ends come from different eras.</summary>
    public const int MinYearsApart = 8;
    /// <summary>Start players tried before the scheduler gives up on today's rules and loosens them.</summary>
    private const int Attempts = 40;

    public GameType Type => GameType.PassItOn;
    public string Slug => GameSlug;
    public string Name => "Pass It On";
    /// <summary>Misses allowed. Names that link are free; the chain's own length is capped by <see cref="MaxLinks"/>.</summary>
    public int MaxGuesses => 3;
    public bool LimitsMisses => true;
    public bool RetriesMisses => true;
    /// <summary>Repeats are by pair, which only the secret records.</summary>
    public bool ReadsRecentSecrets => true;
    public bool IsGenerated => true;
    public bool IncludesRetired => true;
    public bool OffersGiveUp => true;
    public IReadOnlyList<string> Leagues => [LeagueCodes.Nba, LeagueCodes.Nfl, LeagueCodes.Mlb, LeagueCodes.Nhl];

    public async Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        var league = await LeagueAsync(context.League.Id, cancellationToken);
        var graph = league.Graph;
        var known = await db.Players.AsNoTracking()
            .Where(p => p.LeagueId == context.League.Id)
            .OrderByDescending(p => p.Popularity).ThenBy(p => p.Id)
            .Select(p => new { p.Id, p.Popularity })
            .Take(PoolSize * 4)
            .ToListAsync(cancellationToken);
        // Every player's fame, not just the pool's, so the answer chain can prefer names people know.
        var popularity = league.Popularity;
        // Ends need a few seasons on record, so their era and teams are clear.
        var pool = known.Where(p => graph.SpellsOf(p.Id).Select(s => s.Season).Distinct().Count() >= 3).Take(PoolSize).ToList();
        if (pool.Count < 2) return null;

        var recent = Recent(context.RecentSecrets);
        var fresh = pool.Where(p => !recent.Contains(p.Id)).ToList();
        if (fresh.Count < 2) fresh = pool;
        var era = fresh.ToDictionary(p => p.Id, p => Middle(graph, p.Id));
        double Rank(int id) => popularity.GetValueOrDefault(id);

        // Strict first: par 3 or 4 and different eras. Then any era, then any par from 2 to 5, so a small league still gets a puzzle.
        foreach (var (minPar, maxPar, apart) in new[] { (MinPar, MaxPar, MinYearsApart), (MinPar, MaxPar, 0), (2, 5, 0) })
        {
            for (var attempt = 0; attempt < Attempts; attempt++)
            {
                var start = WeightedPick.From(fresh, p => p.Popularity + 10, context.Random);
                var distance = graph.Distances(start.Id);
                var ends = fresh
                    .Where(p => p.Id != start.Id && distance.TryGetValue(p.Id, out var d) && d >= minPar && d <= maxPar
                                && Math.Abs(era[p.Id] - era[start.Id]) >= apart)
                    .ToList();
                if (ends.Count == 0) continue;
                var end = WeightedPick.From(ends, p => p.Popularity + 10, context.Random);
                return await BuildAsync(graph, start.Id, end.Id, Rank, cancellationToken);
            }
        }
        return null;
    }

    public Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken) =>
        EvaluateAsync(puzzle, guess, [], cancellationToken);

    public async Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, IReadOnlyList<GuessRecord> earlier, CancellationToken cancellationToken)
    {
        var secret = GameJson.Read<PassSecret>(puzzle.SecretJson);
        var chain = new List<int> { secret.StartId };
        chain.AddRange(earlier.Where(IsLink).Select(g => g.PlayerId));
        var current = chain[^1];

        if (chain.Contains(guess.Id)) return new GuessEvaluation(false, new JsonObject { ["inChain"] = true }, Miss: false);
        // The same wrong name for the same player again is not charged twice.
        if (earlier.Reverse().TakeWhile(g => !IsLink(g)).Any(g => g.IsMiss && g.PlayerId == guess.Id))
            return new GuessEvaluation(false, new JsonObject { ["again"] = true }, Miss: false);

        var league = await LeagueAsync(puzzle.LeagueId, cancellationToken);
        if (league.Graph.Shared(current, guess.Id) is { } shared)
        {
            var feedback = new JsonObject
            {
                ["via"] = GameJson.Node(await ViaAsync(shared, cancellationToken)),
                ["teams"] = GameJson.Node(await StopsAsync(guess.Id, cancellationToken)),
            };
            if (guess.Id == secret.EndId) return new GuessEvaluation(true, feedback);
            var links = chain.Count; // this name makes chain.Count links
            feedback["link"] = links;
            return new GuessEvaluation(false, feedback, Miss: false, EndsRound: links >= MaxLinks);
        }

        // A miss earns a hint toward a teammate a link nearer the end: the team-season they shared with the current
        // player, and from the second miss on, that teammate's initials too.
        var miss = new JsonObject { ["notTeammate"] = true };
        if (await HintAsync(league, secret, current, chain, cancellationToken) is { } hint)
        {
            miss["hint"] = GameJson.Node(hint.Via);
            if (earlier.Count(g => g.IsMiss) >= 1) miss["initials"] = Initials(hint.Name);
        }
        return new GuessEvaluation(false, miss);
    }

    /// <summary>The ends are in the payload from the start, and each link's feedback carries its own teams.</summary>
    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete) => null;

    public JsonNode Reveal(Puzzle puzzle)
    {
        var secret = GameJson.Read<PassSecret>(puzzle.SecretJson);
        return new JsonObject { ["par"] = secret.Par, ["path"] = GameJson.Node(secret.Path) };
    }

    /// <summary>A guess that joined the chain: the end player, or a teammate named on the way.</summary>
    internal static bool IsLink(GuessRecord guess) => guess.Correct || guess.Feedback?["link"] is not null;

    private async Task<GeneratedPuzzle> BuildAsync(TeammateGraph graph, int startId, int endId, Func<int, double> rank, CancellationToken ct)
    {
        var path = graph.Path(startId, endId, rank)!;
        var players = await db.Players.AsNoTracking()
            .Where(p => path.Contains(p.Id))
            .ToDictionaryAsync(p => p.Id, ct);

        var steps = new List<PassStep>();
        for (var i = 0; i < path.Count; i++)
        {
            var p = players[path[i]];
            var via = i == 0 ? null : await ViaAsync(graph.Shared(path[i - 1], path[i])!.Value, ct);
            steps.Add(new PassStep(p.Id, p.FullName, p.HeadshotUrl, via));
        }

        var payload = new PassPayload(await EndAsync(players[startId], graph, ct), await EndAsync(players[endId], graph, ct), MaxLinks);
        var par = path.Count - 1;
        var secret = new PassSecret($"{startId}-{endId}", startId, endId, par, steps);
        // A longer par and less famous ends are harder.
        var fame = (players[startId].Popularity + players[endId].Popularity) / 2;
        var difficulty = (int)Math.Clamp(Math.Round((par - 2) * 25 + (100 - fame) / 2), 0, 100);
        return new GeneratedPuzzle(endId, GameJson.Write(payload), GameJson.Write(secret), difficulty);
    }

    private async Task<PassPlayer> EndAsync(Player player, TeammateGraph graph, CancellationToken ct)
    {
        var seasons = graph.SpellsOf(player.Id).Select(s => s.Season).ToList();
        return new PassPlayer(player.Id, player.FullName, player.HeadshotUrl,
            seasons.Count > 0 ? seasons.Min() : player.FromYear, seasons.Count > 0 ? seasons.Max() : player.ToYear,
            await StopsAsync(player.Id, ct));
    }

    /// <summary>A player's teams in career order, from their stints, or from their season lines when they have none.</summary>
    private async Task<List<PassStop>> StopsAsync(int playerId, CancellationToken ct)
    {
        var stints = await db.PlayerTeamStints.AsNoTracking()
            .Where(s => s.PlayerId == playerId)
            .OrderBy(s => s.Order).ThenBy(s => s.StartSeason)
            .Select(s => new { s.Team!.Abbreviation, s.Team.City, s.Team.Name, s.Team.LogoUrl, s.StartSeason, s.EndSeason })
            .ToListAsync(ct);
        if (stints.Count > 0) return stints.Select(s => new PassStop(s.Abbreviation, $"{s.City} {s.Name}".Trim(), s.StartSeason, s.EndSeason, s.LogoUrl)).ToList();

        var rows = await db.PlayerSeasonStats.AsNoTracking()
            .Where(s => s.PlayerId == playerId && s.TeamId != null)
            .Select(s => new { s.Season, s.Team!.Abbreviation, s.Team.City, s.Team.Name, s.Team.LogoUrl })
            .ToListAsync(ct);
        var stops = new List<PassStop>();
        foreach (var row in rows.OrderBy(r => r.Season))
        {
            var name = $"{row.City} {row.Name}".Trim();
            if (stops.Count > 0 && stops[^1].Abbreviation == row.Abbreviation && stops[^1].Team == name) stops[^1] = stops[^1] with { To = row.Season };
            else stops.Add(new PassStop(row.Abbreviation, name, row.Season, row.Season, row.LogoUrl));
        }
        return stops;
    }

    private async Task<PassVia> ViaAsync((int TeamId, int Season) spell, CancellationToken ct)
    {
        var team = await db.Teams.AsNoTracking().FirstAsync(t => t.Id == spell.TeamId, ct);
        return new PassVia(team.Abbreviation, team.FullName, spell.Season, team.LogoUrl);
    }

    /// <summary>
    /// The teammate a hint points to, and the team-season that joins them to <paramref name="current"/>. Where the
    /// current player is on the answer chain it is the chain's next player, so the hints and the answer agree;
    /// otherwise it is the best-known teammate a link nearer the end.
    /// </summary>
    private async Task<(PassVia Via, string Name)?> HintAsync(LeagueTeammates league, PassSecret secret, int current, IReadOnlyCollection<int> chain, CancellationToken ct)
    {
        var onPath = secret.Path.Select(s => s.PlayerId).ToList().IndexOf(current);
        if (onPath >= 0 && onPath < secret.Path.Count - 1 && secret.Path[onPath + 1] is { Via: { } via } next && !chain.Contains(next.PlayerId))
            return (via, next.Name);

        // A breadth-first search over a graph already in memory takes milliseconds, so it is not kept between misses.
        var toEnd = league.Graph.Distances(secret.EndId);
        if (league.Graph.CloserVia(current, toEnd, id => league.Popularity.GetValueOrDefault(id), chain.ToHashSet()) is not { } n) return null;
        var name = await db.Players.AsNoTracking().Where(p => p.Id == n.Mate).Select(p => p.FullName).FirstAsync(ct);
        return (await ViaAsync(n.Via, ct), name);
    }

    private Task<Dictionary<int, double>> PopularityAsync(int leagueId, CancellationToken ct) =>
        db.Players.AsNoTracking()
            .Where(p => p.LeagueId == leagueId && p.Popularity > 0)
            .Select(p => new { p.Id, p.Popularity })
            .ToDictionaryAsync(p => p.Id, p => p.Popularity, ct);

    private static readonly HashSet<string> Suffixes = new(StringComparer.OrdinalIgnoreCase) { "Jr.", "Jr", "Sr.", "Sr", "II", "III", "IV", "V" };

    /// <summary>A name's initials, "Karl-Anthony Towns" as "K. T.", leaving out suffixes such as "Jr.".</summary>
    internal static string Initials(string name)
    {
        var parts = name.Split(' ', StringSplitOptions.RemoveEmptyEntries).Where(w => !Suffixes.Contains(w) && char.IsLetter(w[0])).ToList();
        return string.Join(' ', parts.Select(w => $"{char.ToUpperInvariant(w[0])}."));
    }

    /// <summary>The league's teammate graph and fame: kept between requests when there is a cache, until the player data changes.</summary>
    private async Task<LeagueTeammates> LeagueAsync(int leagueId, CancellationToken ct)
    {
        if (graphs is null) return await BuildLeagueAsync(leagueId, "", ct);
        var stamp = await StampAsync(ct);
        return await graphs.GetAsync(leagueId, stamp, c => BuildLeagueAsync(leagueId, stamp, c), ct);
    }

    private async Task<LeagueTeammates> BuildLeagueAsync(int leagueId, string stamp, CancellationToken ct) =>
        new(stamp, new TeammateGraph(await SpellsAsync(leagueId, ct)), await PopularityAsync(leagueId, ct));

    /// <summary>
    /// Changes whenever the player data does: every import adds a run when it starts and finishes it at the end, and new
    /// players, season lines and stints get new ids. The count of finished runs matters because an import also corrects
    /// rows in place, which changes no id: a graph built while a run was still going is rebuilt once that run finishes.
    /// The id parts are the largest key of their table, which the database reads from the index without a scan; the
    /// run table holds a few rows a night.
    /// </summary>
    private async Task<string> StampAsync(CancellationToken ct)
    {
        var run = await db.ImportRuns.MaxAsync(r => (int?)r.Id, ct) ?? 0;
        var finished = await db.ImportRuns.CountAsync(r => r.FinishedAt != null, ct);
        var player = await db.Players.MaxAsync(p => (int?)p.Id, ct) ?? 0;
        var line = await db.PlayerSeasonStats.MaxAsync(s => (int?)s.Id, ct) ?? 0;
        var stint = await db.PlayerTeamStints.MaxAsync(s => (int?)s.Id, ct) ?? 0;
        return $"{run}:{finished}:{player}:{line}:{stint}";
    }

    /// <summary>
    /// Every team-season of the league's players: per-team season lines, and the seasons of each stint, which also
    /// cover players without a stat line (an NFL lineman, a rookie yet to play).
    /// </summary>
    private async Task<List<Spell>> SpellsAsync(int leagueId, CancellationToken ct)
    {
        var rows = db.PlayerSeasonStats.AsNoTracking().Where(s => s.TeamId != null && s.Player!.LeagueId == leagueId);
        var stints = db.PlayerTeamStints.AsNoTracking().Where(s => s.Player!.LeagueId == leagueId);

        var spells = (await rows.Select(s => new { s.PlayerId, TeamId = s.TeamId!.Value, s.Season }).ToListAsync(ct))
            .Select(s => new Spell(s.PlayerId, s.TeamId, s.Season))
            .ToList();
        // A stint spans any seasons missed in the middle of a spell, so where a player has season lines for a team those
        // lines decide, and the stint only adds seasons after the last of them (a season under way, not yet in the stats).
        var lastLine = spells.GroupBy(s => (s.PlayerId, s.TeamId)).ToDictionary(g => g.Key, g => g.Max(s => s.Season));
        var spans = await stints.Select(s => new { s.PlayerId, s.TeamId, s.StartSeason, s.EndSeason, s.Player!.ToYear }).ToListAsync(ct);
        foreach (var s in spans)
        {
            // An open stint runs to the player's last season; a stint with no end and no last season is one season long.
            var end = Math.Max(s.StartSeason, s.EndSeason ?? s.ToYear ?? s.StartSeason);
            // Guards against a bad row joining a player to forty years of rosters.
            if (end - s.StartSeason > 25) continue;
            var from = lastLine.TryGetValue((s.PlayerId, s.TeamId), out var last) ? Math.Max(s.StartSeason, last + 1) : s.StartSeason;
            for (var season = from; season <= end; season++) spells.Add(new Spell(s.PlayerId, s.TeamId, season));
        }
        return spells;
    }

    /// <summary>The middle season of a player's career, for keeping the two ends apart in time.</summary>
    private static double Middle(TeammateGraph graph, int playerId)
    {
        var seasons = graph.SpellsOf(playerId).Select(s => s.Season).ToList();
        return seasons.Count == 0 ? 0 : (seasons.Min() + seasons.Max()) / 2.0;
    }

    /// <summary>The ends of this game's recent puzzles.</summary>
    private static HashSet<int> Recent(IReadOnlyList<string>? secrets)
    {
        var ids = new HashSet<int>();
        foreach (var json in secrets ?? [])
        {
            try
            {
                if (JsonNode.Parse(json) is not JsonObject secret) continue;
                if (secret["startId"] is JsonValue s && s.TryGetValue<int>(out var start)) ids.Add(start);
                if (secret["endId"] is JsonValue e && e.TryGetValue<int>(out var end)) ids.Add(end);
            }
            catch (JsonException)
            {
                // Another game's or an old secret: nothing to avoid.
            }
        }
        return ids;
    }
}
