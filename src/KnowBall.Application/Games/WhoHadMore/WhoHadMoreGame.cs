using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Application.Import;
using KnowBall.Domain;

namespace KnowBall.Application.Games.WhoHadMore;

/// <summary>One side of a matchup: what the card shows. The number stays in the secret until the pick.</summary>
/// <param name="FromYear">First season (start year); null when unknown.</param>
public sealed record MatchupPlayer(int PlayerId, string Name, string? HeadshotUrl, string? Position, int? FromYear, int? ToYear);

/// <param name="Stat">What is compared, in words: "Career points".</param>
/// <param name="Players">The two sides, left ("A") then right ("B").</param>
public sealed record Matchup(string Stat, IReadOnlyList<MatchupPlayer> Players);

public sealed record MatchupPayload(IReadOnlyList<Matchup> Rounds);

/// <param name="Key">The stat's key, such as "nba:pts", which keeps one stat from filling a day.</param>
/// <param name="Values">Each side's number as the page prints it: "38,400" or "27.1".</param>
/// <param name="Approximate">True when the numbers are worked out from per-game averages, so the page says "about".</param>
/// <param name="Winner">The side with more: 0 for the left, 1 for the right.</param>
public sealed record MatchupAnswer(string Stat, string Key, IReadOnlyList<int> PlayerIds, IReadOnlyList<string> Values, bool Approximate, int Winner);

public sealed record MatchupSecret(IReadOnlyList<MatchupAnswer> Rounds);

/// <summary>
/// Who Had More: ten matchups a day. Each shows two players from one league and one stat, such as career points; tap the
/// one who had more. A right pick scores a point, and either way the next matchup comes up; the second wrong pick ends the day.
/// Five right wins and keeps a streak going; ten is perfect. The first matchups are far apart and the last are close.
/// <para>
/// The numbers are regular-season careers added up from the season lines the importer keeps, frozen when the puzzle is
/// made. A player is used only when his lines reach back to his first season, so a career cut short by where a data
/// source starts (the NFL's lines begin in 1999) never shows up as a small number. The NBA's totals are per-game
/// averages times games, so they are rounded to the hundred and shown as "about"; every matchup is at least
/// <see cref="ClosestGap"/> apart, far more than that rounding.
/// </para>
/// </summary>
/// <param name="leagues">Keeps each league's players and their numbers between requests; without one, this game keeps its own.</param>
public sealed class WhoHadMoreGame(ITriviaDb db, LeagueCache? leagues = null) : IPlaceGame
{
    private readonly LeagueCache _leagues = leagues ?? new();

    public const string GameSlug = "who-had-more";
    public const int Rounds = 10;
    /// <summary>The right picks that win the day and keep a streak going.</summary>
    public const int WinningPoints = 5;
    /// <summary>The wrong pick that ends the day. One slip is forgiven, so a day is not over at its first matchup.</summary>
    public const int MaxMisses = 2;
    /// <summary>Dailies use this many of the league's best-known players; practice reaches further down.</summary>
    public const int DailyPool = 400;
    public const int PracticePool = 1200;
    /// <summary>At most this many matchups a day compare the same stat.</summary>
    public const int MaxRoundsPerStat = 2;
    /// <summary>A player is not in a matchup again until this many puzzles have gone by, when the pool allows.</summary>
    public const int PlayerRestPuzzles = 7;
    /// <summary>The middles of the two careers are at most this many years apart when the pool allows, so the years are no giveaway.</summary>
    public const int MaxEraGap = 12;
    /// <summary>The closest two numbers may be, as a share of the larger one.</summary>
    public const double ClosestGap = 0.06;

    /// <summary>
    /// The share of his best season a player still active could add before the puzzle is played: dailies are made up to 30
    /// days ahead, which is five of an NFL season's 17 games and less of the other leagues' seasons.
    /// </summary>
    public const double AddedBeforePlay = 0.3;

    /// <summary>The picks, by side: the left player and the right one.</summary>
    public const string Left = "A";
    public const string Right = "B";

    public GameType Type => GameType.WhoHadMore;
    public string Slug => GameSlug;
    public string Name => "Who Had More";
    /// <summary>The most picks a day can take; also the top of the points scale the stats count wins on.</summary>
    public int MaxGuesses => Rounds;
    public bool IsGenerated => true;
    public bool IncludesRetired => true;
    public IReadOnlyList<string> Leagues => [LeagueCodes.Nba, LeagueCodes.Nfl, LeagueCodes.Mlb, LeagueCodes.Nhl];
    /// <summary>Twenty players a puzzle, so repeats are read from the secrets.</summary>
    public bool ReadsRecentSecrets => true;
    public string Prompt => "Tap the player who had more.";

    /// <summary>How far apart a matchup's two numbers are, as a share of the larger one, by round: wide early, close late.</summary>
    internal static (double Min, double Max) GapFor(int round) => round switch
    {
        < 3 => (0.35, 0.75),
        < 7 => (0.15, 0.40),
        _ => (ClosestGap, 0.20),
    };

    public async Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        var stats = StatCategory.For(context.League.Code);
        if (stats.Count == 0) return null;
        // Kept apart, so the importer, which only makes dailies, never reads the larger pool.
        var size = context.Practice ? PracticePool : DailyPool;
        var careers = await _leagues.GetAsync(db, $"{GameSlug}:{size}", context.League.Id, async c =>
            (await LoadAsync(context.League, size, c)).Select(career => Contender.From(career, stats)).ToList(), cancellationToken);
        if (careers.Count < Rounds * 2) return null;

        var resting = (context.RecentSecrets ?? []).TakeLast(PlayerRestPuzzles)
            .Select(TryRead).OfType<MatchupSecret>()
            .SelectMany(s => s.Rounds).SelectMany(r => r.PlayerIds).ToHashSet();

        // Fresh players first; a league too small for that may bring recent ones back, then mix eras, then let a close lead
        // stand. Each is tried a few times, because an early matchup can take the players a late one needed.
        var year = context.AsOf.Year;
        var rounds = Attempts(() => Build(careers, stats, context.Random, resting, sameEra: true, year))
            ?? Attempts(() => Build(careers, stats, context.Random, new HashSet<int>(), sameEra: true, year))
            ?? Attempts(() => Build(careers, stats, context.Random, new HashSet<int>(), sameEra: false, year))
            ?? Attempts(() => Build(careers, stats, context.Random, new HashSet<int>(), sameEra: false, asOfYear: null));
        if (rounds is null) return null;

        var payload = new MatchupPayload(rounds.Select(r => new Matchup(r.Stat.Label, r.Sides.Select(c => c.Player).ToList())).ToList());
        var secret = new MatchupSecret(rounds.Select(r => new MatchupAnswer(
            r.Stat.Label, r.Stat.Key, r.Sides.Select(s => s.Player.PlayerId).ToList(), r.Values.Select(v => r.Stat.Format(v)).ToList(),
            r.Stat.Approximate, r.Values[0] > r.Values[1] ? 0 : 1)).ToList());
        return new GeneratedPuzzle(null, GameJson.Write(payload), GameJson.Write(secret));
    }

    /// <summary>How many times each pass of the generator starts the day again before it gives up on that pass.</summary>
    private const int BuildAttempts = 6;

    private static List<Round>? Attempts(Func<List<Round>?> build)
    {
        for (var attempt = 0; attempt < BuildAttempts; attempt++)
        {
            if (build() is { } rounds) return rounds;
        }
        return null;
    }

    private sealed record Round(StatCategory Stat, IReadOnlyList<Contender> Sides, IReadOnlyList<double> Values);

    private static List<Round>? Build(IReadOnlyList<Contender> careers, IReadOnlyList<StatCategory> stats, Random random, IReadOnlySet<int> resting, bool sameEra, int? asOfYear)
    {
        var used = new HashSet<int>();
        var rounds = new List<Round>();
        for (var index = 0; index < Rounds; index++)
        {
            var (min, max) = GapFor(index);
            Round? made = null;
            // Stats still open today, never the one just played, in a random order.
            var open = stats
                .Where(s => rounds.Count(r => r.Stat.Key == s.Key) < MaxRoundsPerStat && rounds.LastOrDefault()?.Stat.Key != s.Key)
                .OrderBy(_ => random.Next())
                .ToList();
            foreach (var stat in open)
            {
                var pool = careers
                    .Where(c => !used.Contains(c.Player.PlayerId) && !resting.Contains(c.Player.PlayerId) && c.Numbers.ContainsKey(stat.Key))
                    .Select(c => (Career: c, c.Numbers[stat.Key].Value))
                    .ToList();
                if (pool.Count < 2) continue;

                // A few tries at a first player, each looking for a second the right distance away.
                for (var attempt = 0; attempt < 8 && made is null; attempt++)
                {
                    var first = WeightedPick.From(pool, c => c.Career.Popularity + 5, random);
                    var partners = pool
                        .Where(c => c.Career.Player.PlayerId != first.Career.Player.PlayerId && InRange(Gap(first.Value, c.Value), min, max))
                        .Where(c => !sameEra || Math.Abs(c.Career.Middle - first.Career.Middle) <= MaxEraGap)
                        .Where(c => asOfYear is not { } now || LeadHolds(stat, first, c, now))
                        .ToList();
                    if (partners.Count == 0) continue;
                    var second = WeightedPick.From(partners, c => c.Career.Popularity + 5, random);
                    var sides = random.Next(2) == 0 ? new[] { first, second } : [second, first];
                    made = new Round(stat, sides.Select(s => s.Career).ToList(), sides.Select(s => s.Value).ToList());
                }
                if (made is not null) break;
            }
            if (made is null) return null;
            rounds.Add(made);
            foreach (var side in made.Sides) used.Add(side.Player.PlayerId);
        }
        return rounds;
    }

    /// <summary>
    /// Whether the leader will still lead when the puzzle is played. A player who has retired, or a stat that is not a
    /// running total, never moves; one still playing must be further behind than he could make up by then.
    /// </summary>
    internal static bool LeadHolds(StatCategory stat, (Contender Career, double Value) a, (Contender Career, double Value) b, int asOfYear)
    {
        var (behind, ahead) = a.Value < b.Value ? (a, b) : (b, a);
        if (!stat.RunningTotal || behind.Career.LastSeason < asOfYear - 1) return true;
        return ahead.Value - behind.Value >= AddedBeforePlay * behind.Career.Numbers[stat.Key].BestSeason;
    }

    private static bool InRange(double gap, double min, double max) => gap >= min && gap <= max;

    /// <summary>How far apart two numbers are, as a share of the larger: 0 when equal.</summary>
    internal static double Gap(double a, double b) => Math.Max(a, b) <= 0 ? 0 : Math.Abs(a - b) / Math.Max(a, b);

    public PlaceJudgement Judge(Puzzle puzzle, IReadOnlyList<GuessRecord> guesses, string place, Guid? requestId)
    {
        var side = place.Trim().ToUpperInvariant() switch { Left => 0, Right => 1, _ => -1 };
        if (side < 0) return new PlaceJudgement(null, "Pick one of the two players.");
        if (Score(guesses).Complete) return new PlaceJudgement(null, "This puzzle is finished.");

        var round = guesses.Count;
        var answer = GameJson.Read<MatchupSecret>(puzzle.SecretJson).Rounds[round];
        var picked = GameJson.Read<MatchupPayload>(puzzle.PayloadJson).Rounds[round].Players[side];
        var correct = side == answer.Winner;
        // The round is over either way, so both numbers come back with the pick.
        var feedback = new JsonObject
        {
            ["round"] = round,
            ["pick"] = side,
            ["winner"] = answer.Winner,
            ["values"] = new JsonArray(answer.Values.Select(v => (JsonNode)JsonValue.Create(v)).ToArray()),
            ["approximate"] = answer.Approximate,
        };
        return new PlaceJudgement(new GuessRecord(picked.PlayerId, picked.Name, picked.HeadshotUrl, correct, feedback, requestId, Place: side == 0 ? Left : Right));
    }

    /// <summary>A point for each right pick; the day ends at the second wrong one, or after the last matchup.</summary>
    public PlaceScore Score(IReadOnlyList<GuessRecord> guesses)
    {
        var points = guesses.Count(g => g.Correct);
        var complete = guesses.Count(g => !g.Correct) >= MaxMisses || guesses.Count >= Rounds;
        return new PlaceScore(points, complete, complete && points >= WinningPoints);
    }

    public Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken) =>
        throw new NotSupportedException("Who Had More is played by picking a side, not by naming players.");

    /// <summary>Every matchup is in the payload from the start; each pick brings back its two numbers.</summary>
    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete) => null;

    public JsonNode Reveal(Puzzle puzzle) =>
        new JsonObject
        {
            ["rounds"] = new JsonArray(GameJson.Read<MatchupSecret>(puzzle.SecretJson).Rounds
                .Select(r => (JsonNode)new JsonObject
                {
                    ["winner"] = r.Winner,
                    ["values"] = new JsonArray(r.Values.Select(v => (JsonNode)JsonValue.Create(v)).ToArray()),
                    ["approximate"] = r.Approximate,
                })
                .ToArray()),
        };

    /// <summary>The league's best-known players whose season lines cover their whole career, with those lines.</summary>
    private async Task<List<Career>> LoadAsync(League league, int size, CancellationToken ct)
    {
        var players = await db.Players.AsNoTracking()
            .Where(p => p.LeagueId == league.Id && p.SeasonStats.Any(s => s.IsSeasonTotal))
            .OrderByDescending(p => p.Popularity).ThenBy(p => p.Id)
            .Take(size)
            .ToListAsync(ct);
        var ids = players.Select(p => p.Id).ToList();
        var lines = (await db.PlayerSeasonStats.AsNoTracking()
                .Where(s => ids.Contains(s.PlayerId) && s.IsSeasonTotal)
                .ToListAsync(ct))
            .ToLookup(s => s.PlayerId);
        var allStars = league.Code == LeagueCodes.Nba
            ? (await db.Awards.AsNoTracking()
                    .Where(a => ids.Contains(a.PlayerId) && a.Type == AwardTypes.AllStar)
                    .Select(a => a.PlayerId)
                    .ToListAsync(ct))
                .CountBy(id => id).ToDictionary(x => x.Key, x => x.Value)
            : [];

        var careers = new List<Career>();
        foreach (var player in players)
        {
            // Only seasons he played count. A roster season with no stat line (the NFL keeps those from before its stats
            // begin in 1999) must not pass for the start of his record.
            var seasons = lines[player.Id].OrderBy(s => s.Season).Select(SeasonLine.Read).Where(s => s.Games > 0).ToList();
            if (seasons.Count == 0) continue;
            // A career whose stats start after his first season is only part of one: leave it out.
            if (player.FromYear is { } from && seasons[0].Season > from) continue;
            careers.Add(new Career(player, seasons, allStars.GetValueOrDefault(player.Id)));
        }
        return careers;
    }

    private static MatchupSecret? TryRead(string json)
    {
        try { return GameJson.Read<MatchupSecret>(json); }
        catch (System.Text.Json.JsonException) { return null; }
    }
}

/// <summary>One season's line: the per-game averages basketball keeps and the counting totals the other leagues keep.</summary>
internal sealed record SeasonLine(int Season, int Games, double? Points, double? Rebounds, double? Assists, IReadOnlyDictionary<string, double> Totals)
{
    public double this[string key] => Totals.GetValueOrDefault(key);

    public static SeasonLine Read(PlayerSeasonStat row)
    {
        var totals = new Dictionary<string, double>();
        if (!string.IsNullOrWhiteSpace(row.StatsJson) && JsonNode.Parse(row.StatsJson) is JsonObject json)
        {
            foreach (var (key, value) in json)
            {
                if (value is JsonValue v && v.TryGetValue<double>(out var number)) totals[key] = number;
            }
        }
        return new SeasonLine(row.Season, row.Games ?? 0, row.PointsPerGame, row.ReboundsPerGame, row.AssistsPerGame, totals);
    }
}

/// <summary>A player and his season lines, oldest first.</summary>
internal sealed record Career(Player Player, IReadOnlyList<SeasonLine> Seasons, int AllStars)
{
    public int FirstSeason => Seasons[0].Season;
    public int LastSeason => Seasons[^1].Season;
    /// <summary>The middle of his career, for keeping a matchup's two players in one era.</summary>
    public double Middle => (FirstSeason + LastSeason) / 2.0;

    /// <summary>A per-game average times games, added up over the career; null when a season with games lacks it.</summary>
    public double? Total(Func<SeasonLine, double?> perGame)
    {
        var total = 0.0;
        foreach (var season in Seasons.Where(s => s.Games > 0))
        {
            if (perGame(season) is not { } average) return null;
            total += average * season.Games;
        }
        return total;
    }

    public double Sum(string key) => Seasons.Sum(s => s[key]);
}

/// <param name="Value">The career number as the page shows it.</param>
/// <param name="BestSeason">The most one season added, for a stat that is a running total; 0 for the others.</param>
internal readonly record struct ContenderNumber(double Value, double BestSeason);

/// <summary>A player who can be in a matchup and his numbers, worked out once so his season lines need not be kept.</summary>
/// <param name="Numbers">By stat key, only the stats he has enough of to be compared on.</param>
internal sealed record Contender(MatchupPlayer Player, double Popularity, double Middle, int LastSeason, IReadOnlyDictionary<string, ContenderNumber> Numbers)
{
    public static Contender From(Career career, IReadOnlyList<StatCategory> stats)
    {
        var numbers = new Dictionary<string, ContenderNumber>();
        foreach (var stat in stats)
        {
            if (stat.Shown(career) is not { } value || value < stat.Minimum) continue;
            var best = stat.RunningTotal ? career.Seasons.Max(s => stat.Value(career with { Seasons = [s] }) ?? 0) : 0;
            numbers[stat.Key] = new ContenderNumber(value, best);
        }
        var player = career.Player;
        return new Contender(
            new MatchupPlayer(player.Id, player.FullName, player.HeadshotUrl, player.Position, career.FirstSeason, career.LastSeason),
            player.Popularity, career.Middle, career.LastSeason, numbers);
    }
}

/// <summary>A stat a matchup can compare, and how to work it out from a career.</summary>
/// <param name="Minimum">The least a player needs to be compared on it, so a kicker is never in a passing-yards matchup.</param>
/// <param name="Approximate">True when worked out from per-game averages: rounded to the hundred and shown as "about".</param>
/// <param name="Decimals">Places the number is shown with: 1 for a per-game average, 0 for a count.</param>
/// <param name="RunningTotal">True when it grows game by game, so an active player's number moves after the puzzle is made.</param>
internal sealed record StatCategory(
    string Key, string Label, double Minimum, Func<Career, double?> Value, bool Approximate = false, int Decimals = 0, bool RunningTotal = true)
{
    /// <summary>The number as the page shows it, so two players never look tied while one wins.</summary>
    public double? Shown(Career career) => Value(career) is { } v
        ? Approximate ? Math.Round(v / 100, MidpointRounding.AwayFromZero) * 100 : Math.Round(v, Decimals, MidpointRounding.AwayFromZero)
        : null;

    public string Format(double value) => value.ToString(Decimals == 0 ? "N0" : $"N{Decimals}", CultureInfo.InvariantCulture);

    private static readonly IReadOnlyList<StatCategory> Basketball =
    [
        new("nba:pts", "Career points", 2000, c => c.Total(s => s.Points), Approximate: true),
        new("nba:reb", "Career rebounds", 1000, c => c.Total(s => s.Rebounds), Approximate: true),
        new("nba:ast", "Career assists", 800, c => c.Total(s => s.Assists), Approximate: true),
        new("nba:gp", "Games played", 200, c => c.Seasons.Sum(s => s.Games)),
        // Seasons of 40 games or more, so a few hot games never count as a season.
        new("nba:best", "Best season, points per game", 10, c => c.Seasons.Where(s => s.Games >= 40 && s.Points is not null).Select(s => s.Points).Max(), Decimals: 1, RunningTotal: false),
        new("nba:allstar", "All-Star selections", 1, c => c.AllStars, RunningTotal: false),
    ];

    private static readonly IReadOnlyList<StatCategory> Football =
    [
        new("nfl:pyd", "Career passing yards", 5000, c => c.Sum("pyd")),
        new("nfl:ptd", "Career passing touchdowns", 30, c => c.Sum("ptd")),
        new("nfl:ryd", "Career rushing yards", 2000, c => c.Sum("ryd")),
        new("nfl:rtd", "Career rushing touchdowns", 15, c => c.Sum("rtd")),
        new("nfl:rec", "Career receptions", 150, c => c.Sum("rec")),
        new("nfl:wyd", "Career receiving yards", 2000, c => c.Sum("wyd")),
        new("nfl:wtd", "Career receiving touchdowns", 15, c => c.Sum("wtd")),
        new("nfl:sk", "Career sacks", 20, c => c.Sum("sk")),
        new("nfl:dint", "Career interceptions (defense)", 10, c => c.Sum("dint")),
    ];

    private static readonly IReadOnlyList<StatCategory> Baseball =
    [
        new("mlb:h", "Career hits", 500, c => c.Sum("h")),
        new("mlb:hr", "Career home runs", 50, c => c.Sum("hr")),
        new("mlb:rbi", "Career RBIs", 300, c => c.Sum("rbi")),
        new("mlb:sb", "Career stolen bases", 75, c => c.Sum("sb")),
        new("mlb:w", "Career wins (pitching)", 40, c => c.Sum("w")),
        new("mlb:k", "Career strikeouts (pitching)", 500, c => c.Sum("k")),
        new("mlb:sv", "Career saves", 50, c => c.Sum("sv")),
    ];

    private static readonly IReadOnlyList<StatCategory> Hockey =
    [
        new("nhl:g", "Career goals", 100, c => c.Sum("g")),
        new("nhl:a", "Career assists", 150, c => c.Sum("a")),
        new("nhl:pts", "Career points", 250, c => c.Sum("pts")),
        new("nhl:gp", "Games played", 300, c => c.Seasons.Sum(s => s.Games)),
        new("nhl:w", "Career wins (goalie)", 75, c => c.Sum("w")),
        new("nhl:so", "Career shutouts", 15, c => c.Sum("so")),
    ];

    public static IReadOnlyList<StatCategory> For(string league) => league switch
    {
        LeagueCodes.Nba => Basketball,
        LeagueCodes.Nfl => Football,
        LeagueCodes.Mlb => Baseball,
        LeagueCodes.Nhl => Hockey,
        _ => [],
    };
}
