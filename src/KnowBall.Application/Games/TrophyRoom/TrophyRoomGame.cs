using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Application.Import;
using KnowBall.Domain;

namespace KnowBall.Application.Games.TrophyRoom;

/// <summary>One trophy on the shelf: the award's code, its short and full names, and "AL" or "NL" when a baseball award has one winner in each league.</summary>
public sealed record ShelfTrophy(string Award, string Short, string Name, string? Group = null);

/// <param name="Season">Start year: 2015 is 2015-16 in the NBA and NHL; the season's one year in the NFL and MLB.</param>
public sealed record TrophyPayload(int Season, IReadOnlyList<ShelfTrophy> Trophies);

public sealed record TrophyTeam(string City, string Name, string Abbreviation, string? LogoUrl);

/// <summary>Who won one trophy, with the hints a miss unlocks: the team, then the position, then the season's line.</summary>
public sealed record TrophyWinner(int PlayerId, string Name, string? HeadshotUrl, TrophyTeam? Team, string? Position, string? Line);

/// <param name="Key">The league's season, "2015", which keeps it from coming round again too soon.</param>
/// <param name="Winners">The winners, in the same order as the payload's trophies.</param>
public sealed record TrophySecret(string Key, IReadOnlyList<TrophyWinner> Winners);

/// <summary>An award a league's shelf holds, in shelf order.</summary>
public sealed record ShelfAward(string Type, string Short, string Name);

/// <summary>
/// One season's trophy shelf: name the winner of each award. A right name fills every trophy that player won that
/// season. Each miss opens one more hint on every trophy: the winner's team, then his position, then his line that
/// season. Four misses end the round. Any finished season whose shelf holds at least <see cref="MinTrophies"/> winners
/// is in the pool, daily and practice alike; the dailies go round the pool without repeats until it is used up.
/// </summary>
public sealed class TrophyRoomGame(ITriviaDb db) : IGame
{
    public const string GameSlug = "trophy-room";
    /// <summary>A season with fewer winners on its shelf is too thin to play.</summary>
    public const int MinTrophies = 4;
    /// <summary>The hints a trophy has: team, position, stat line.</summary>
    public const int Hints = 3;

    public static readonly IReadOnlyList<ShelfAward> Basketball =
    [
        new(AwardTypes.Mvp, "MVP", "Most Valuable Player"),
        new(AwardTypes.DefensivePlayer, "DPOY", "Defensive Player of the Year"),
        new(AwardTypes.Rookie, "ROY", "Rookie of the Year"),
        new(AwardTypes.SixthMan, "6MOY", "Sixth Man of the Year"),
        new(AwardTypes.MostImproved, "MIP", "Most Improved Player"),
        new(AwardTypes.Clutch, "Clutch", "Clutch Player of the Year"),
    ];

    public static readonly IReadOnlyList<ShelfAward> Football =
    [
        new(AwardTypes.Mvp, "MVP", "Most Valuable Player"),
        new(AwardTypes.OffensivePlayer, "OPOY", "Offensive Player of the Year"),
        new(AwardTypes.DefensivePlayer, "DPOY", "Defensive Player of the Year"),
        new(AwardTypes.OffensiveRookie, "OROY", "Offensive Rookie of the Year"),
        new(AwardTypes.DefensiveRookie, "DROY", "Defensive Rookie of the Year"),
        new(AwardTypes.Comeback, "CPOY", "Comeback Player of the Year"),
    ];

    /// <summary>Each baseball award has a winner in each league, so the shelf holds up to six.</summary>
    public static readonly IReadOnlyList<ShelfAward> Baseball =
    [
        new(AwardTypes.Mvp, "MVP", "Most Valuable Player"),
        new(AwardTypes.CyYoung, "Cy Young", "Cy Young Award"),
        new(AwardTypes.Rookie, "ROY", "Rookie of the Year"),
    ];

    public static readonly IReadOnlyList<ShelfAward> Hockey =
    [
        new(AwardTypes.Mvp, "Hart", "Hart Trophy"),
        new(AwardTypes.ArtRoss, "Art Ross", "Art Ross Trophy"),
        new(AwardTypes.Vezina, "Vezina", "Vezina Trophy"),
        new(AwardTypes.Norris, "Norris", "Norris Trophy"),
        new(AwardTypes.Rookie, "Calder", "Calder Trophy"),
        new(AwardTypes.ConnSmythe, "Conn Smythe", "Conn Smythe Trophy"),
    ];

    public GameType Type => GameType.TrophyRoom;
    public string Slug => GameSlug;
    public string Name => "Trophy Room";
    /// <summary>Misses allowed; right answers are free.</summary>
    public int MaxGuesses => 4;
    public bool LimitsMisses => true;
    /// <summary>Repeats are by season, which only the secret records.</summary>
    public bool ReadsRecentSecrets => true;
    public bool IsGenerated => true;
    public bool IncludesRetired => true;
    public IReadOnlyList<string> Leagues => [LeagueCodes.Nba, LeagueCodes.Nfl, LeagueCodes.Mlb, LeagueCodes.Nhl];

    /// <summary>Players to name: one who won two trophies is one name.</summary>
    public int AnswersIn(Puzzle puzzle) => GameJson.Read<TrophySecret>(puzzle.SecretJson).Winners.Select(w => w.PlayerId).Distinct().Count();

    public static IReadOnlyList<ShelfAward> ShelfOf(string league) => league switch
    {
        LeagueCodes.Nfl => Football,
        LeagueCodes.Mlb => Baseball,
        LeagueCodes.Nhl => Hockey,
        _ => Basketball,
    };

    /// <summary>
    /// The latest season whose awards are all given out by <paramref name="asOf"/>: an NBA or NHL season once the next
    /// one starts in October, an NFL season once the next starts in September (its honors come in February), and an
    /// MLB season in December, once its awards are given out in November.
    /// </summary>
    public static int LastFinishedSeason(string league, DateOnly asOf) => league switch
    {
        LeagueCodes.Mlb => asOf.Month == 12 ? asOf.Year : asOf.Year - 1,
        LeagueCodes.Nfl => asOf.Month >= 9 ? asOf.Year - 1 : asOf.Year - 2,
        _ => asOf.Month >= 10 ? asOf.Year - 1 : asOf.Year - 2,
    };

    /// <summary>
    /// How many different trophies a season's winners fill. Each baseball award has a winner in each league, so there
    /// every winner counts; elsewhere a second winner of one award (co-winners, or an ABA winner filed before the ABA's
    /// awards had their own types) does not make a thin season playable. The NBA seasons before 1982-83 hold only the
    /// MVP and Rookie of the Year, so they stay out.
    /// </summary>
    internal static int Trophies(string league, IEnumerable<string> types) =>
        league == LeagueCodes.Mlb ? types.Count() : types.Distinct(StringComparer.Ordinal).Count();

    public async Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        var shelf = ShelfOf(context.League.Code);
        var types = shelf.Select(a => a.Type).ToList();
        var last = LastFinishedSeason(context.League.Code, context.AsOf);
        var won = await db.Awards.AsNoTracking()
            .Where(a => a.Player!.LeagueId == context.League.Id && types.Contains(a.Type) && a.Season <= last)
            .Select(a => new { a.Season, a.Type, a.PlayerId })
            .ToListAsync(cancellationToken);
        var seasons = won
            .GroupBy(a => a.Season)
            .Where(g => Trophies(context.League.Code, g.Select(a => a.Type)) >= MinTrophies)
            .OrderBy(g => g.Key)
            .Select(g => g.Key)
            .ToList();
        if (seasons.Count == 0) return null;

        var lastUsed = new Dictionary<string, int>();
        var recent = context.Practice ? [] : context.RecentSecrets ?? [];
        for (var i = 0; i < recent.Count; i++)
        {
            if (KeyOf(recent[i]) is { } key) lastUsed[key] = i;
        }
        string Key(int season) => season.ToString(CultureInfo.InvariantCulture);
        var fresh = seasons.Where(s => !lastUsed.ContainsKey(Key(s))).OrderBy(_ => context.Random.Next()).ToList();
        var stale = seasons.Where(s => lastUsed.ContainsKey(Key(s))).OrderBy(s => lastUsed[Key(s)]);
        foreach (var season in fresh.Concat(stale))
        {
            if (await BuildAsync(context.League, season, shelf, cancellationToken) is { } puzzle) return puzzle;
        }
        return null;
    }

    public Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken)
    {
        var secret = GameJson.Read<TrophySecret>(puzzle.SecretJson);
        var slots = new JsonArray();
        for (var i = 0; i < secret.Winners.Count; i++)
        {
            if (secret.Winners[i].PlayerId == guess.Id) slots.Add(i);
        }
        if (slots.Count == 0) return Task.FromResult(new GuessEvaluation(false));
        // A named winner's team goes with him, so the shelf can show its logo beside his headshot.
        var feedback = new JsonObject { ["slots"] = slots };
        if (secret.Winners[slots[0]!.GetValue<int>()].Team is { } team) feedback["team"] = GameJson.Node(team);
        return Task.FromResult(new GuessEvaluation(true, feedback));
    }

    /// <summary>
    /// The hints open after this many misses, one list per trophy in shelf order: <c>team</c> after the first miss,
    /// <c>position</c> after the second, <c>line</c> after the third. All of them once the round is over.
    /// </summary>
    public bool OffersGiveUp => true;

    /// <summary>What each hint opens on every trophy, in order.</summary>
    public static readonly IReadOnlyList<string> HintLabels = ["Team", "Position", "Stat line"];

    /// <summary>A hint spends a miss to open the next hint on every trophy without naming anyone.</summary>
    public JsonNode? Hint(Puzzle puzzle, IReadOnlyList<GuessRecord> earlier)
    {
        var misses = earlier.Count(g => g.IsMiss);
        return misses < Hints ? JsonValue.Create(HintLabels[misses]) : null;
    }

    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete)
    {
        var open = complete ? Hints : Math.Min(misses, Hints);
        var secret = GameJson.Read<TrophySecret>(puzzle.SecretJson);
        var hints = new JsonArray();
        foreach (var w in secret.Winners)
        {
            var hint = new JsonObject();
            if (open >= 1 && w.Team is not null) hint["team"] = GameJson.Node(w.Team);
            if (open >= 2 && w.Position is not null) hint["position"] = w.Position;
            // Dailies queued before empty stats were left out still hold them, so they are dropped here too.
            if (open >= 3 && WithoutEmpty(w.Position, w.Line) is { } line) hint["line"] = line;
            hints.Add(hint);
        }
        return new JsonObject { ["open"] = open, ["hints"] = hints };
    }

    public JsonNode Reveal(Puzzle puzzle) =>
        new JsonObject
        {
            ["winners"] = new JsonArray(GameJson.Read<TrophySecret>(puzzle.SecretJson).Winners
                .Select(w => (JsonNode)new JsonObject
                {
                    ["playerId"] = w.PlayerId, ["name"] = w.Name, ["headshotUrl"] = w.HeadshotUrl,
                    ["team"] = w.Team is null ? null : GameJson.Node(w.Team),
                })
                .ToArray()),
        };

    private async Task<GeneratedPuzzle?> BuildAsync(League league, int season, IReadOnlyList<ShelfAward> shelf, CancellationToken ct)
    {
        var types = shelf.Select(a => a.Type).ToList();
        var awards = await db.Awards.AsNoTracking()
            .Include(a => a.Player)
            .Where(a => a.Player!.LeagueId == league.Id && a.Season == season && types.Contains(a.Type))
            .ToListAsync(ct);
        if (Trophies(league.Code, awards.Select(a => a.Type)) < MinTrophies) return null;

        var ids = awards.Select(a => a.PlayerId).Distinct().ToList();
        var rows = await db.PlayerSeasonStats.AsNoTracking()
            .Include(s => s.Team)
            .Where(s => s.Season == season && ids.Contains(s.PlayerId))
            .ToListAsync(ct);
        var stints = await db.PlayerTeamStints.AsNoTracking()
            .Include(s => s.Team)
            .Where(s => ids.Contains(s.PlayerId) && s.StartSeason <= season && (s.EndSeason == null || s.EndSeason >= season))
            .ToListAsync(ct);

        var winners = new Dictionary<int, TrophyWinner>();
        foreach (var player in awards.Select(a => a.Player!).DistinctBy(p => p.Id))
        {
            var mine = rows.Where(r => r.PlayerId == player.Id).ToList();
            var team = TeamOf(mine, stints.Where(s => s.PlayerId == player.Id));
            var total = mine.FirstOrDefault(r => r.IsSeasonTotal) ?? mine.OrderByDescending(r => r.Games ?? 0).FirstOrDefault();
            var position = PositionThen(league.Code, player.Position, total);
            winners[player.Id] = new TrophyWinner(
                player.Id, player.FullName, player.HeadshotUrl,
                team is null ? null : new TrophyTeam(team.City, team.Name, team.Abbreviation, team.LogoUrl),
                position,
                total is null ? null : Line(league.Code, position, total));
        }

        // Awards go back further than the seasons read, and a winner with no team has only a position to hint at.
        if (winners.Values.Any(w => w.Team is null)) return null;

        var trophies = new List<ShelfTrophy>();
        var order = new List<TrophyWinner>();
        foreach (var award in shelf)
        {
            var these = awards.Where(a => a.Type == award.Type).OrderBy(a => a.Player!.FullName, StringComparer.Ordinal).ToList();
            var groups = these.Select(a => GroupOf(league.Code, winners[a.PlayerId].Team?.Abbreviation, rows.Where(r => r.PlayerId == a.PlayerId), season)).ToList();
            // A league label only helps when it tells the winners apart: one AL and one NL.
            var labelled = these.Count > 1 && groups.All(g => g is not null) && groups.Distinct().Count() == groups.Count;
            foreach (var (a, i) in these.Select((a, i) => (a, i)).OrderBy(x => labelled ? groups[x.i] : null, StringComparer.Ordinal))
            {
                trophies.Add(new ShelfTrophy(award.Type, award.Short, award.Name, labelled ? groups[i] : null));
                order.Add(winners[a.PlayerId]);
            }
        }

        var payload = new TrophyPayload(season, trophies);
        var secret = new TrophySecret(season.ToString(CultureInfo.InvariantCulture), order);

        // Older seasons and lesser-known winners are harder.
        var fame = order.Average(w => awards.First(a => a.PlayerId == w.PlayerId).Player!.Popularity);
        var difficulty = (int)Math.Clamp(Math.Round(100 - fame + Math.Max(0, 2000 - season) / 2.0), 0, 100);
        return new GeneratedPuzzle(null, GameJson.Write(payload), GameJson.Write(secret), difficulty);
    }

    /// <summary>The team he played for that season: his one team, or the one he played the most games for; failing stat rows, the spell covering the season.</summary>
    internal static Team? TeamOf(IReadOnlyList<PlayerSeasonStat> rows, IEnumerable<PlayerTeamStint> stints) =>
        rows.FirstOrDefault(r => r.IsSeasonTotal && r.Team is not null)?.Team
        ?? rows.Where(r => !r.IsSeasonTotal && r.Team is not null).OrderByDescending(r => r.Games ?? 0).ThenBy(r => r.Id).FirstOrDefault()?.Team
        ?? stints.Where(s => s.Team is not null).OrderBy(s => s.Order).FirstOrDefault()?.Team;

    /// <summary>
    /// The position he won it at. A baseball player's record has one position for his whole career, so Robin Yount would
    /// be the shortstop he once was in the year he won the MVP in center field; the season's own line says where he
    /// played, and a pitcher's starts whether he was a starter. A two-way player stays one.
    /// </summary>
    internal static string? PositionThen(string league, string? position, PlayerSeasonStat? season)
    {
        if (string.IsNullOrWhiteSpace(position)) return null;
        if (league != LeagueCodes.Mlb || position == "TWP" || season is null || PlayedAt(season.StatsJson) is not { } played) return position;
        if (played != "P") return played;
        var t = Totals(season.StatsJson);
        return t.GetValueOrDefault("gs") * 2 >= t.GetValueOrDefault("pg") ? "SP" : "RP";
    }

    private static string? PlayedAt(string statsJson) =>
        !string.IsNullOrWhiteSpace(statsJson) && JsonNode.Parse(statsJson) is JsonObject json && json["pos"] is JsonValue v && v.TryGetValue<string>(out var position)
            ? position
            : null;

    /// <summary>
    /// "AL" or "NL" for a baseball winner, by the league of the team he played the most games for. The Astros played in
    /// the National League before 2013 and the Brewers in the American before 1998; teams carry their league today.
    /// Null outside baseball.
    /// </summary>
    internal static string? GroupOf(string league, string? abbreviation, IEnumerable<PlayerSeasonStat> rows, int season)
    {
        if (league != LeagueCodes.Mlb) return null;
        var team = rows.Where(r => !r.IsSeasonTotal && r.Team is not null).OrderByDescending(r => r.Games ?? 0).FirstOrDefault()?.Team
                   ?? rows.FirstOrDefault(r => r.Team is not null)?.Team;
        var code = team?.Abbreviation ?? abbreviation;
        return code switch
        {
            "HOU" when season < 2013 => "NL",
            "MIL" when season < 1998 => "AL",
            _ => team?.Conference is "AL" or "NL" ? team.Conference : null,
        };
    }

    /// <summary>
    /// The season in one line. NBA: "30.1 pts · 5.4 reb · 6.7 ast". NFL: "4,031 pass yds · 26 TD · 5 INT", "1,229 rush
    /// yds · 12 TD", "1,400 rec yds · 10 TD", or "48 tkl · 15.5 sacks · 2 INT" for a defender. MLB: ".292 avg · 39 HR
    /// · 102 RBI", or "19–5 · 2.53 ERA · 197 K" for a pitcher. NHL: "26 G · 62 A · 88 pts", or "36 W · 2.37 GAA · .915"
    /// for a goalie. A stat he had none of is left out.
    /// </summary>
    internal static string? Line(string league, string? position, PlayerSeasonStat row) =>
        WithoutEmpty(position, FullLine(league, position, row));

    /// <summary>
    /// The line without its empty stats: a lineman's "0 INT", or a save percentage from before it was kept. A quarterback's
    /// "0 INT" stays, since throwing none is a feat. Null when nothing is left.
    /// </summary>
    internal static string? WithoutEmpty(string? position, string? line)
    {
        if (line is null) return null;
        var parts = line.Split(" · ").Where(p => !IsEmptyStat(p) || (position == "QB" && p == "0 INT")).ToList();
        return parts.Count == 0 ? null : string.Join(" · ", parts);

        // "0 INT", "0.00 GAA" and the bare percentage ".000"; a record such as "0–3" is not one number.
        static bool IsEmptyStat(string part) => part == ".000" || part.StartsWith("0 ", StringComparison.Ordinal) || part.StartsWith("0.0 ", StringComparison.Ordinal) || part.StartsWith("0.00 ", StringComparison.Ordinal);
    }

    private static string? FullLine(string league, string? position, PlayerSeasonStat row)
    {
        var t = Totals(row.StatsJson);
        double T(string key) => t.GetValueOrDefault(key);
        static string N(double n) => Math.Round(n).ToString("N0", CultureInfo.InvariantCulture);
        static string Rate(double n, int places) => n.ToString("F" + places, CultureInfo.InvariantCulture).TrimStart('0');
        switch (league)
        {
            case LeagueCodes.Nfl:
                return position switch
                {
                    "QB" => $"{N(T("pyd"))} pass yds · {N(T("ptd"))} TD · {N(T("int"))} INT",
                    "RB" or "HB" or "FB" => $"{N(T("ryd"))} rush yds · {N(T("rtd"))} TD",
                    "WR" or "TE" => $"{N(T("wyd"))} rec yds · {N(T("wtd"))} TD",
                    _ when t.ContainsKey("tkl") || t.ContainsKey("sk") =>
                        $"{N(T("tkl"))} tkl · {T("sk").ToString("0.#", CultureInfo.InvariantCulture)} {(T("sk") == 1 ? "sack" : "sacks")} · {N(T("dint"))} INT",
                    _ => null,
                };
            case LeagueCodes.Mlb:
                if (position is "P" or "SP" or "RP" && T("outs") > 0)
                    return $"{N(T("w"))}–{N(T("l"))} · {(T("er") * 27 / T("outs")).ToString("F2", CultureInfo.InvariantCulture)} ERA · {N(T("k"))} K";
                return T("ab") > 0 ? $"{Rate(T("h") / T("ab"), 3)} avg · {N(T("hr"))} HR · {N(T("rbi"))} RBI" : null;
            case LeagueCodes.Nhl:
                return position == "G"
                    ? $"{N(T("w"))} W · {T("gaa").ToString("F2", CultureInfo.InvariantCulture)} GAA · {Rate(T("svp"), 3)}"
                    : $"{N(T("g"))} G · {N(T("a"))} A · {N(T("pts"))} pts";
            default:
                return row.PointsPerGame is { } points
                    ? $"{points.ToString("F1", CultureInfo.InvariantCulture)} pts · {(row.ReboundsPerGame ?? 0).ToString("F1", CultureInfo.InvariantCulture)} reb · {(row.AssistsPerGame ?? 0).ToString("F1", CultureInfo.InvariantCulture)} ast"
                    : null;
        }
    }

    private static Dictionary<string, double> Totals(string statsJson)
    {
        var totals = new Dictionary<string, double>();
        if (!string.IsNullOrWhiteSpace(statsJson) && JsonNode.Parse(statsJson) is JsonObject json)
        {
            foreach (var (key, value) in json)
            {
                if (value is JsonValue v && v.TryGetValue<double>(out var number)) totals[key] = number;
            }
        }
        return totals;
    }

    private static string? KeyOf(string secretJson)
    {
        try
        {
            return JsonNode.Parse(secretJson)?["key"]?.GetValue<string>();
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            return null;
        }
    }
}
