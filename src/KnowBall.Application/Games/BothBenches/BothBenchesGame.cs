using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Domain;

namespace KnowBall.Application.Games.BothBenches;

/// <summary>A team along the top or down the side of the grid: the franchise as it is known today.</summary>
public sealed record BenchTeam(int TeamId, string Name, string Abbreviation, string? LogoUrl);

/// <param name="Rows">The three teams down the side.</param>
/// <param name="Columns">The three teams along the top. Square <c>r * 3 + c</c> joins row r and column c.</param>
/// <param name="MaxMisses">Names that do not fit before the grid is over.</param>
public sealed record BenchPayload(IReadOnlyList<BenchTeam> Rows, IReadOnlyList<BenchTeam> Columns, int MaxMisses);

public sealed record BenchPick(int PlayerId, string Name, string? HeadshotUrl);

/// <param name="Count">How many players in the data fit the square.</param>
/// <param name="Best">The best-known of them, for the answers shown once the grid is over.</param>
public sealed record BenchSquare(int Square, int Count, IReadOnlyList<BenchPick> Best);

/// <param name="Key">The six teams by id, sorted, so the same grid does not come round again too soon.</param>
public sealed record BenchSecret(string Key, IReadOnlyList<BenchSquare> Squares);

/// <summary>
/// Both Benches: a 3 by 3 grid with a team over each column and beside each row. Fill a square by naming a player who
/// played for both of its teams. A player fills one square at most. Names that fit are free; the third that does not
/// ends the grid. Each filled square is a point, and six of nine wins the day. Once the grid is over, each filled
/// square shows how many other players named the same person (<see cref="BothBenchesCrowd"/>).
/// </summary>
/// <param name="leagues">Keeps each league's rosters between requests; without one, this game keeps its own.</param>
public sealed class BothBenchesGame(ITriviaDb db, LeagueCache? leagues = null) : IGridGame
{
    private readonly LeagueCache _leagues = leagues ?? new();

    public const string GameSlug = "both-benches";
    public const int Size = 3;
    public const int Squares = Size * Size;
    public const int MaxMisses = 3;
    /// <summary>The squares that win the day and keep a streak going.</summary>
    public const int WinningPoints = 6;
    /// <summary>A daily's squares each have at least this many answers...</summary>
    public const int MinAnswers = 3;
    /// <summary>...and at least one among the league's best-known players, so no square needs a deep cut to fill.</summary>
    public const int KnownPool = 800;
    /// <summary>The answers the reveal lists for a square.</summary>
    public const int Shown = 5;
    private const int Attempts = 400;

    public GameType Type => GameType.BothBenches;
    public string Slug => GameSlug;
    public string Name => "Both Benches";
    /// <summary>The top of the points scale: a square a point. Misses are capped by <see cref="MaxMisses"/> instead.</summary>
    public int MaxGuesses => Squares;
    public bool IsGenerated => true;
    public bool IncludesRetired => true;
    /// <summary>Stopping early keeps the squares filled so far; see <see cref="Stop"/>.</summary>
    public bool OffersGiveUp => true;
    public bool ReadsRecentSecrets => true;
    public IReadOnlyList<string> Leagues => [LeagueCodes.Nba, LeagueCodes.Nfl, LeagueCodes.Mlb, LeagueCodes.Nhl];

    public async Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        var (teams, rosters, rank) = await _leagues.GetAsync(db, GameSlug, context.League.Id, c => LeagueAsync(context.League.Id, c), cancellationToken);
        bool Known(int playerId) => rank.TryGetValue(playerId, out var place) && place < KnownPool;

        // Only franchises still playing go on the grid, under their name today.
        var open = rosters.Keys.Where(id => teams[id].ActiveTo is null).OrderBy(id => id).ToList();
        var recent = (context.RecentSecrets ?? []).Select(TryKey).OfType<string>().ToHashSet();

        // Each pair's answers, and whether a well-known player is among them, worked out once.
        var pairs = new Dictionary<(int, int), (int Count, bool Known)>();
        (int Count, bool Known) Pair(int a, int b)
        {
            var key = a < b ? (a, b) : (b, a);
            if (!pairs.TryGetValue(key, out var pair))
            {
                var both = rosters[a].Where(rosters[b].Contains).ToList();
                pairs[key] = pair = (both.Count, both.Any(Known));
            }
            return pair;
        }
        bool Fair(int a, int b, int least, bool needKnown) => Pair(a, b) is var p && p.Count >= least && (!needKnown || p.Known);

        // Strict first; a small league (or the test data) still gets a grid with fewer answers a square, and a repeat
        // only once nothing fresh can be made. Every grid must be winnable with a different player in each square, and
        // all but the last resort fillable in full.
        foreach (var (least, needKnown, fresh, fillable) in new[]
                 { (MinAnswers, true, true, Squares), (2, false, true, Squares), (1, false, true, Squares), (1, false, false, WinningPoints) })
        {
            for (var attempt = 0; attempt < Attempts && open.Count >= Size * 2; attempt++)
            {
                var rows = open.OrderBy(_ => context.Random.Next()).Take(Size).ToList();
                var columns = open
                    .Where(id => !rows.Contains(id) && rows.All(r => Fair(r, id, least, needKnown)))
                    .OrderBy(_ => context.Random.Next())
                    .Take(Size)
                    .ToList();
                if (columns.Count < Size) continue;
                var key = Key(rows.Concat(columns));
                if (fresh && recent.Contains(key)) continue;

                var answers = Enumerable.Range(0, Squares)
                    .Select(i => rosters[rows[i / Size]].Where(rosters[columns[i % Size]].Contains).ToList())
                    .ToList();
                // Each square's answers can overlap with the others', and a player fills one square only.
                if (MostFilled(answers) < fillable) continue;

                var best = answers.Select(both => both.Where(rank.ContainsKey).OrderBy(id => rank[id]).Take(Shown).ToList()).ToList();
                var shown = best.SelectMany(ids => ids).Distinct().ToList();
                var picks = await db.Players.AsNoTracking()
                    .Where(p => shown.Contains(p.Id))
                    .Select(p => new BenchPick(p.Id, p.FullName, p.HeadshotUrl))
                    .ToDictionaryAsync(p => p.PlayerId, cancellationToken);
                var squares = answers.Select((both, i) => new BenchSquare(i, both.Count, best[i].Select(id => picks[id]).ToList())).ToList();

                BenchTeam Show(int id) => new(id, teams[id].FullName, teams[id].Abbreviation, teams[id].LogoUrl);
                var payload = new BenchPayload(rows.Select(Show).ToList(), columns.Select(Show).ToList(), MaxMisses);
                // Harder when the thinnest square has few answers.
                var difficulty = Math.Clamp(10 - squares.Min(s => s.Count), 0, 10);
                return new GeneratedPuzzle(null, GameJson.Write(payload), GameJson.Write(new BenchSecret(key, squares)), difficulty);
            }
        }
        return null;
    }

    /// <summary>
    /// Judges a name for one square, against the player's career as the data has it now, so a trade since the grid was
    /// made still counts. A miss says which of the square's two teams the player did play for.
    /// </summary>
    public async Task<PlaceJudgement> JudgeAsync(Puzzle puzzle, IReadOnlyList<GuessRecord> guesses, int square, Player player, Guid? requestId, CancellationToken cancellationToken)
    {
        if (square is < 0 or >= Squares) return new PlaceJudgement(null, "Pick a square on the grid.");
        if (Score(guesses).Complete) return new PlaceJudgement(null, "This puzzle is finished.");
        var cell = square.ToString(System.Globalization.CultureInfo.InvariantCulture);
        if (guesses.Any(g => g.Correct && g.Place == cell)) return new PlaceJudgement(null, "That square is filled.");
        if (guesses.Any(g => g.Correct && g.PlayerId == player.Id)) return new PlaceJudgement(null, $"{player.FullName} already fills a square.");
        if (guesses.Any(g => g.PlayerId == player.Id && g.Place == cell)) return new PlaceJudgement(null, $"You already tried {player.FullName} there.");

        var payload = GameJson.Read<BenchPayload>(puzzle.PayloadJson);
        var row = payload.Rows[square / Size].TeamId;
        var column = payload.Columns[square % Size].TeamId;
        var played = await FranchisesOfAsync(player.Id, puzzle.LeagueId, cancellationToken);
        var correct = played.Contains(row) && played.Contains(column);
        var feedback = new JsonObject { ["square"] = square };
        if (!correct)
        {
            feedback["row"] = played.Contains(row);
            feedback["column"] = played.Contains(column);
        }
        return new PlaceJudgement(new GuessRecord(player.Id, player.FullName, player.HeadshotUrl, correct, feedback, requestId, Place: cell));
    }

    /// <summary>
    /// The most squares that can be filled at once with a different player in each: a maximum matching of squares to
    /// players, found by augmenting paths. Nine squares keep it small.
    /// </summary>
    internal static int MostFilled(IReadOnlyList<List<int>> answers)
    {
        var squareOf = new Dictionary<int, int>();
        bool Place(int square, HashSet<int> seen)
        {
            foreach (var player in answers[square])
            {
                if (!seen.Add(player)) continue;
                if (!squareOf.TryGetValue(player, out var other) || Place(other, seen))
                {
                    squareOf[player] = square;
                    return true;
                }
            }
            return false;
        }
        var filled = 0;
        for (var square = 0; square < answers.Count; square++)
            if (Place(square, [])) filled++;
        return filled;
    }

    public PlaceScore Score(IReadOnlyList<GuessRecord> guesses)
    {
        var points = guesses.Count(g => g.Correct);
        var complete = points >= Squares || guesses.Count(g => g.IsMiss) >= MaxMisses;
        return new PlaceScore(points, complete, complete && points >= WinningPoints);
    }

    /// <summary>The grid ended early by the player: the squares filled so far still count, and six still win.</summary>
    public PlaceScore Stop(IReadOnlyList<GuessRecord> guesses)
    {
        var points = guesses.Count(g => g.Correct);
        return new PlaceScore(points, true, points >= WinningPoints);
    }

    public Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken) =>
        throw new NotSupportedException("Both Benches names a player for a square.");

    /// <summary>The whole grid shows from the start.</summary>
    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete) => null;

    public JsonNode Reveal(Puzzle puzzle) =>
        new JsonObject { ["squares"] = GameJson.Node(GameJson.Read<BenchSecret>(puzzle.SecretJson).Squares) };

    /// <summary>The franchises (by the id of the team each is today) a player played for, from stints and season lines.</summary>
    private async Task<HashSet<int>> FranchisesOfAsync(int playerId, int leagueId, CancellationToken ct)
    {
        var teams = await TeamsAsync(leagueId, ct);
        var ids = await db.PlayerTeamStints.AsNoTracking().Where(s => s.PlayerId == playerId).Select(s => s.TeamId)
            .Concat(db.PlayerSeasonStats.AsNoTracking().Where(s => s.PlayerId == playerId && s.TeamId != null).Select(s => s.TeamId!.Value))
            .Distinct()
            .ToListAsync(ct);
        return ids.Where(teams.ContainsKey).Select(id => Root(teams, id)).ToHashSet();
    }

    private async Task<BenchLeague> LeagueAsync(int leagueId, CancellationToken ct)
    {
        var teams = await TeamsAsync(leagueId, ct);
        var rosters = await RostersAsync(leagueId, teams, ct);
        var ranked = await db.Players.AsNoTracking().Where(p => p.LeagueId == leagueId)
            .OrderByDescending(p => p.Popularity).ThenBy(p => p.Id)
            .Select(p => p.Id)
            .ToListAsync(ct);
        return new BenchLeague(teams, rosters, ranked.Index().ToDictionary(p => p.Item, p => p.Index));
    }

    /// <summary>Every player who played for each franchise, keyed by the team the franchise is today.</summary>
    private async Task<Dictionary<int, HashSet<int>>> RostersAsync(int leagueId, Dictionary<int, TeamRow> teams, CancellationToken ct)
    {
        var stints = await db.PlayerTeamStints.AsNoTracking().Where(s => s.Player!.LeagueId == leagueId)
            .Select(s => new { s.PlayerId, s.TeamId }).Distinct().ToListAsync(ct);
        var lines = await db.PlayerSeasonStats.AsNoTracking().Where(s => s.TeamId != null && s.Player!.LeagueId == leagueId)
            .Select(s => new { s.PlayerId, TeamId = s.TeamId!.Value }).Distinct().ToListAsync(ct);
        var rosters = new Dictionary<int, HashSet<int>>();
        foreach (var row in stints.Concat(lines))
        {
            if (!teams.ContainsKey(row.TeamId)) continue;
            var root = Root(teams, row.TeamId);
            if (!rosters.TryGetValue(root, out var roster)) rosters[root] = roster = [];
            roster.Add(row.PlayerId);
        }
        return rosters;
    }

    private async Task<Dictionary<int, TeamRow>> TeamsAsync(int leagueId, CancellationToken ct) =>
        await db.Teams.AsNoTracking().Where(t => t.LeagueId == leagueId)
            .Select(t => new TeamRow(t.Id, t.FranchiseId, t.City, t.Name, t.Abbreviation, t.LogoUrl, t.ActiveTo))
            .ToDictionaryAsync(t => t.Id, ct);

    /// <summary>The team a franchise is today: the SuperSonics' id leads to the Thunder's.</summary>
    internal static int Root(IReadOnlyDictionary<int, TeamRow> teams, int id)
    {
        // Followed a few steps at most, in case a renamed team points at another renamed team.
        for (var step = 0; step < 8 && teams.TryGetValue(id, out var team) && team.FranchiseId is { } next && next != id && teams.ContainsKey(next); step++)
            id = next;
        return id;
    }

    internal static string Key(IEnumerable<int> teamIds) => string.Join(',', teamIds.Order());

    private static string? TryKey(string json)
    {
        try { return GameJson.Read<BenchSecret>(json).Key; }
        catch (System.Text.Json.JsonException) { return null; }
    }

    /// <summary>What a grid is made from. Ids only, as it is kept in memory for every league; names are read for the few shown.</summary>
    /// <param name="Rosters">Every player who played for each franchise, by the team it is today.</param>
    /// <param name="Rank">Each player's place in the league by popularity, the best known at 0.</param>
    private sealed record BenchLeague(Dictionary<int, TeamRow> Teams, Dictionary<int, HashSet<int>> Rosters, Dictionary<int, int> Rank);

    internal sealed record TeamRow(int Id, int? FranchiseId, string City, string Name, string Abbreviation, string? LogoUrl, int? ActiveTo)
    {
        public string FullName => $"{City} {Name}".Trim();
    }
}
