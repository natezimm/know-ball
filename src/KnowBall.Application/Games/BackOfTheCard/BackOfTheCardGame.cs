using System.Globalization;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Application.Games.CareerPath;
using KnowBall.Application.Games.ScoutingReport;
using KnowBall.Application.Import;
using KnowBall.Domain;

namespace KnowBall.Application.Games.BackOfTheCard;

/// <summary>One printed line on the card. <see cref="Season"/> is the start year: 2013 is 2013-14.</summary>
public sealed record CardSeason(int Season, int Games, double Points, double Rebounds, double Assists);

/// <summary>The career line under the seasons: per-game averages weighted by games played.</summary>
public sealed record CardCareer(int Seasons, int Games, double Points, double Rebounds, double Assists);

public sealed record CardPayload(IReadOnlyList<CardSeason> Seasons, CardCareer Career);

/// <summary>A football or baseball card's stat column after games, and how many decimals it prints with.</summary>
public sealed record CardColumn(string Label, int Decimals);

/// <summary>One printed football season: games and the season totals, one value per column.</summary>
public sealed record FootballCardSeason(int Season, int Games, IReadOnlyList<double> Values);

/// <summary>The career line: totals over every printed season, and rates worked out from them.</summary>
public sealed record FootballCardCareer(int Seasons, int Games, IReadOnlyList<double> Values);

/// <summary>
/// A card of season totals: the columns suit his position (for football passing, rushing, receiving or defence; for
/// baseball hitting or pitching; for hockey a skater's or a goalie's line). <paramref name="SplitYears"/> is true when a
/// season spans two years, as a hockey one does (2023 is 2023-24); a football or baseball season goes by its own year.
/// </summary>
public sealed record FootballCardPayload(
    IReadOnlyList<CardColumn> Columns, IReadOnlyList<FootballCardSeason> Seasons, FootballCardCareer Career, bool SplitYears = false);

/// <param name="Teams">The club for each printed season, in the same order: "OKC", or "BKN/PHX" for a season split by a trade.</param>
/// <param name="Stamps">The award printed beside each season, or null; the best one when there were several.</param>
public sealed record CardSecret(
    int PlayerId,
    string Name,
    string? HeadshotUrl,
    IReadOnlyList<string> Teams,
    string Position,
    string? Height,
    IReadOnlyList<string?> Stamps,
    string Drafted,
    CareerHint Origin);

/// <summary>
/// The back of a player's trading card with the name blacked out: every season's games, points,
/// rebounds and assists, or for a football or baseball player the season totals his position is known by. Five guesses; each of the first four misses uncovers more of the card: the
/// clubs, then position and height, then award stamps, then the draft line and college, so the last
/// guess is made with the whole card showing.
/// </summary>
public sealed class BackOfTheCardGame(ITriviaDb db) : IGame
{
    public const string GameSlug = "back-of-the-card";

    /// <summary>A card needs at least this many seasons on it to be a puzzle.</summary>
    public const int MinSeasons = 5;
    /// <summary>Answers are drawn from this many of the best-known players with enough seasons.</summary>
    public const int PoolSize = 300;
    /// <summary>Answers played at least one season from this year on.</summary>
    public const int MinLastSeason = 1980;
    /// <summary>Football answers began their careers this season or later: the first with season stats.</summary>
    public const int NflMinFirstSeason = 1999;
    /// <summary>Baseball answers debuted this season or later, the first the MLB import reads, so no season is missing.</summary>
    public const int MlbMinFirstSeason = 1960;

    /// <summary>What each miss uncovers, in order. The labels are shown before they open.</summary>
    public static readonly IReadOnlyList<string> Steps = ["Teams", "Position", "Awards", "Draft"];

    private Dictionary<int, List<int>> _pools = [];

    public GameType Type => GameType.BackOfTheCard;
    public string Slug => GameSlug;
    public string Name => "Back of the Card";
    /// <summary>One guess per step and a last one with the whole card open, so no miss is wasted.</summary>
    public int MaxGuesses => Steps.Count + 1;
    public bool IsGenerated => true;
    public bool IncludesRetired => true;
    public IReadOnlyList<string> Leagues => [LeagueCodes.Nba, LeagueCodes.Nfl, LeagueCodes.Mlb, LeagueCodes.Nhl];

    public async Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        var pool = await PoolAsync(context.League.Id, cancellationToken);
        if (pool.Count == 0) return null;

        var fresh = pool.Where(id => !context.RecentAnswerIds.Contains(id)).ToList();
        if (fresh.Count == 0) fresh = pool;
        var popularity = await db.Players.AsNoTracking()
            .Where(p => fresh.Contains(p.Id))
            .Select(p => new { p.Id, p.Popularity })
            .ToListAsync(cancellationToken);
        var answerId = WeightedPick.From(popularity.OrderBy(p => p.Id).ToList(), p => p.Popularity + 10, context.Random).Id;

        var answer = await db.Players.AsNoTracking()
            .Include(p => p.SeasonStats).ThenInclude(s => s.Team)
            .Include(p => p.Stints)
            .Include(p => p.Awards)
            .FirstAsync(p => p.Id == answerId, cancellationToken);

        var awards = answer.Awards.ToLookup(a => a.Season, a => a.Type);
        var hints = CareerPathGame.HintsFor(answer, context.League.Code);
        CardSecret Secret(IEnumerable<int> printed, List<string> teams, Func<IEnumerable<string>, string?> stamp) => new(
            answer.Id,
            answer.FullName,
            answer.HeadshotUrl,
            teams,
            answer.Position ?? "Unknown",
            answer.HeightInches is { } inches ? AttributeComparer.FormatHeight(inches) : null,
            printed.Select(season => stamp(awards[season])).ToList(),
            hints[1].Value!,
            hints[2]);

        if (context.League.Code == LeagueCodes.Nfl)
        {
            var (lines, clubs) = Lines(answer.SeasonStats, answer.Stints, s => s.Games > 0 ? FootballLine.Read(s) : null);
            var payload = FootballCard(answer.Position, lines);
            var secret = Secret(lines.Select(l => l.Season), clubs, FootballStamp);
            return new GeneratedPuzzle(answer.Id, GameJson.Write(payload), GameJson.Write(secret), Difficulty: lines.Count);
        }
        else if (context.League.Code == LeagueCodes.Mlb)
        {
            var (lines, clubs) = Lines(answer.SeasonStats, answer.Stints, s => s.Games > 0 ? FootballLine.Read(s) : null);
            var payload = BaseballCard(answer.Position, lines);
            var secret = Secret(lines.Select(l => l.Season), clubs, BaseballStamp);
            return new GeneratedPuzzle(answer.Id, GameJson.Write(payload), GameJson.Write(secret), Difficulty: lines.Count);
        }
        else if (context.League.Code == LeagueCodes.Nhl)
        {
            var (lines, clubs) = Lines(answer.SeasonStats, answer.Stints, s => s.Games > 0 ? FootballLine.Read(s) : null);
            var payload = HockeyCard(answer.Position, lines);
            var secret = Secret(lines.Select(l => l.Season), clubs, HockeyStamp);
            return new GeneratedPuzzle(answer.Id, GameJson.Write(payload), GameJson.Write(secret), Difficulty: lines.Count);
        }
        else
        {
            var (seasons, teams) = Lines(answer.SeasonStats, answer.Stints);
            var payload = new CardPayload(seasons, Career(seasons));
            var secret = Secret(seasons.Select(s => s.Season), teams, Stamp);
            return new GeneratedPuzzle(answer.Id, GameJson.Write(payload), GameJson.Write(secret), Difficulty: seasons.Count);
        }
    }

    public Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken)
    {
        var secret = GameJson.Read<CardSecret>(puzzle.SecretJson);
        return Task.FromResult(new GuessEvaluation(guess.Id == secret.PlayerId));
    }

    public bool OffersGiveUp => true;

    /// <summary>A hint spends a guess to open the next step of the card, by its label, without naming anyone.</summary>
    public JsonNode? Hint(Puzzle puzzle, IReadOnlyList<GuessRecord> earlier)
    {
        var misses = earlier.Count(g => g.IsMiss);
        return misses < Steps.Count ? JsonValue.Create(Steps[misses]) : null;
    }

    /// <summary>
    /// One step of the card opens per wrong guess, and a finished game shows it all. Locked parts are
    /// absent, so nothing about them reaches the browser early.
    /// </summary>
    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete)
    {
        var secret = GameJson.Read<CardSecret>(puzzle.SecretJson);
        var open = complete ? Steps.Count : Math.Min(misses, Steps.Count);

        var clues = new JsonObject
        {
            ["steps"] = new JsonArray(Steps.Select((label, i) => (JsonNode)new JsonObject { ["label"] = label, ["open"] = i < open }).ToArray()),
        };
        if (open >= 1) clues["teams"] = new JsonArray(secret.Teams.Select(t => (JsonNode)JsonValue.Create(t)).ToArray());
        if (open >= 2)
        {
            clues["position"] = secret.Position;
            if (secret.Height is not null) clues["height"] = secret.Height;
        }
        if (open >= 3) clues["stamps"] = new JsonArray(secret.Stamps.Select(s => (JsonNode?)(s is null ? null : JsonValue.Create(s))).ToArray());
        if (open >= 4)
        {
            clues["drafted"] = secret.Drafted;
            clues["origin"] = new JsonObject { ["label"] = secret.Origin.Label, ["value"] = secret.Origin.Value };
        }
        return clues;
    }

    public JsonNode Reveal(Puzzle puzzle)
    {
        var secret = GameJson.Read<CardSecret>(puzzle.SecretJson);
        return new JsonObject
        {
            ["playerId"] = secret.PlayerId,
            ["name"] = secret.Name,
            ["headshotUrl"] = secret.HeadshotUrl,
        };
    }

    /// <summary>
    /// The printed seasons, oldest first, and the club for each. A traded player's season is one
    /// line from the combined row, with the clubs he played for that year joined by a slash in the
    /// order he played for them, which comes from his stints (the stat rows are not in that order).
    /// </summary>
    internal static (List<CardSeason> Seasons, List<string> Teams) Lines(IEnumerable<PlayerSeasonStat> stats, IEnumerable<PlayerTeamStint> stints) =>
        Lines(stats, stints, total => total is { Games: > 0, PointsPerGame: not null }
            ? new CardSeason(
                total.Season,
                total.Games.Value,
                Math.Round(total.PointsPerGame.Value, 1),
                Math.Round(total.ReboundsPerGame ?? 0, 1),
                Math.Round(total.AssistsPerGame ?? 0, 1))
            : null);

    /// <summary>
    /// The printed seasons and their clubs, with <paramref name="line"/> making each season's line from its combined
    /// row, or null to leave the season off the card.
    /// </summary>
    internal static (List<T> Seasons, List<string> Teams) Lines<T>(IEnumerable<PlayerSeasonStat> stats, IEnumerable<PlayerTeamStint> stints, Func<PlayerSeasonStat, T?> line)
        where T : class
    {
        var spells = stints.ToList();
        // The stint with that club nearest the season: the one covering it, if the stints are complete.
        int Played(PlayerSeasonStat row) => spells
            .Where(s => s.TeamId == row.TeamId)
            .OrderBy(s => Math.Max(0, Math.Max(s.StartSeason - row.Season, row.Season - (s.EndSeason ?? int.MaxValue))))
            .Select(s => s.Order)
            .DefaultIfEmpty(int.MaxValue)
            .First();

        var seasons = new List<T>();
        var teams = new List<string>();
        foreach (var year in stats.GroupBy(s => s.Season).OrderBy(g => g.Key))
        {
            var total = year.FirstOrDefault(s => s.IsSeasonTotal);
            if (total is null || line(total) is not { } printed) continue;
            seasons.Add(printed);

            var clubs = total.Team is { } one
                ? [one.Abbreviation]
                : year.Where(s => !s.IsSeasonTotal && s.Team is not null).OrderBy(Played).ThenBy(s => s.Id).Select(s => s.Team!.Abbreviation).Distinct().ToList();
            teams.Add(clubs.Count > 0 ? string.Join('/', clubs) : "—");
        }
        return (seasons, teams);
    }

    internal static CardCareer Career(IReadOnlyList<CardSeason> seasons)
    {
        var games = seasons.Sum(s => s.Games);
        double Average(Func<CardSeason, double> stat) =>
            games == 0 ? 0 : Math.Round(seasons.Sum(s => stat(s) * s.Games) / games, 1);
        return new CardCareer(seasons.Count, games, Average(s => s.Points), Average(s => s.Rebounds), Average(s => s.Assists));
    }

    /// <summary>The one award a card would print beside a season, best first.</summary>
    internal static string? Stamp(IEnumerable<string> awards)
    {
        var won = awards.ToHashSet(StringComparer.Ordinal);
        if (won.Contains(AwardTypes.Mvp)) return "MVP";
        if (won.Contains(AwardTypes.AbaMvp)) return "ABA MVP";
        if (won.Contains(AwardTypes.DefensivePlayer)) return "DPOY";
        if (won.Contains(AwardTypes.Rookie)) return "ROY";
        if (won.Contains(AwardTypes.AbaRookie)) return "ABA ROY";
        if (won.Contains(AwardTypes.SixthMan)) return "6MOY";
        if (won.Contains(AwardTypes.MostImproved)) return "MIP";
        if (won.Any(a => a.StartsWith(AwardTypes.AllLeague, StringComparison.Ordinal))) return "All-NBA";
        if (won.Contains(AwardTypes.AllStar)) return "All-Star";
        return null;
    }

    /// <summary>
    /// The award a football card prints beside a season, best first. A second-team All-Pro is printed as "All-Pro 2nd".
    /// </summary>
    internal static string? FootballStamp(IEnumerable<string> awards)
    {
        var won = awards.ToHashSet(StringComparer.Ordinal);
        if (won.Contains(AwardTypes.Mvp)) return "MVP";
        if (won.Contains(AwardTypes.OffensivePlayer)) return "OPOY";
        if (won.Contains(AwardTypes.DefensivePlayer)) return "DPOY";
        if (won.Contains(AwardTypes.SuperBowlMvp)) return "SB MVP";
        if (won.Contains(AwardTypes.OffensiveRookie)) return "OROY";
        if (won.Contains(AwardTypes.DefensiveRookie)) return "DROY";
        if (won.Contains(AwardTypes.Comeback)) return "CPOY";
        if (won.Contains(AwardTypes.AllPro + "1")) return "All-Pro";
        if (won.Contains(AwardTypes.AllPro + "2")) return "All-Pro 2nd";
        if (won.Contains(AwardTypes.ProBowl)) return "Pro Bowl";
        return null;
    }

    /// <summary>
    /// The award a baseball card prints beside a season, best first. The Stats API's awards are kept as
    /// <see cref="AwardTypes"/> by the MLB import.
    /// </summary>
    internal static string? BaseballStamp(IEnumerable<string> awards)
    {
        var won = awards.ToHashSet(StringComparer.Ordinal);
        if (won.Contains(AwardTypes.Mvp)) return "MVP";
        if (won.Contains(AwardTypes.CyYoung)) return "Cy Young";
        if (won.Contains(AwardTypes.WorldSeriesMvp)) return "WS MVP";
        if (won.Contains(AwardTypes.Rookie)) return "ROY";
        if (won.Contains(AwardTypes.AllStar)) return "All-Star";
        if (won.Contains(AwardTypes.SilverSlugger)) return "Silver Slugger";
        if (won.Contains(AwardTypes.GoldGlove)) return "Gold Glove";
        return null;
    }

    /// <summary>
    /// The award a hockey card prints beside a season, best first. The Stanley Cup is a team's, so it ranks under every
    /// trophy a player wins on his own but over the Lady Byng.
    /// </summary>
    internal static string? HockeyStamp(IEnumerable<string> awards)
    {
        var won = awards.ToHashSet(StringComparer.Ordinal);
        if (won.Contains(AwardTypes.Mvp)) return "Hart";
        if (won.Contains(AwardTypes.ConnSmythe)) return "Conn Smythe";
        if (won.Contains(AwardTypes.ArtRoss)) return "Art Ross";
        if (won.Contains(AwardTypes.RocketRichard)) return "Rocket Richard";
        if (won.Contains(AwardTypes.Norris)) return "Norris";
        if (won.Contains(AwardTypes.Vezina)) return "Vezina";
        if (won.Contains(AwardTypes.TedLindsay)) return "Lindsay";
        if (won.Contains(AwardTypes.Selke)) return "Selke";
        if (won.Contains(AwardTypes.Rookie)) return "Calder";
        if (won.Contains(AwardTypes.StanleyCup)) return "Stanley Cup";
        if (won.Contains(AwardTypes.LadyByng)) return "Lady Byng";
        return null;
    }

    /// <summary>One season's totals (football, baseball or hockey), read from the stat row's card JSON.</summary>
    internal sealed record FootballLine(int Season, int Games, IReadOnlyDictionary<string, double> Totals)
    {
        public double this[string key] => Totals.GetValueOrDefault(key);

        public static FootballLine Read(PlayerSeasonStat row)
        {
            var totals = new Dictionary<string, double>();
            if (JsonNode.Parse(string.IsNullOrWhiteSpace(row.StatsJson) ? "{}" : row.StatsJson) is JsonObject json)
            {
                foreach (var (key, value) in json)
                {
                    if (value is JsonValue v && v.TryGetValue<double>(out var number)) totals[key] = number;
                }
            }
            return new FootballLine(row.Season, row.Games ?? 0, totals);
        }
    }

    /// <summary>The stat columns for a position, and how to fill them from a season's totals (or a career's).</summary>
    private sealed record FootballColumns(IReadOnlyList<CardColumn> Columns, Func<Func<string, double>, double[]> Values);

    private static double Rate(double part, double whole, double scale = 1) => whole > 0 ? Math.Round(part / whole * scale, 1) : 0;

    private static readonly FootballColumns Passing = new(
        [new("Cmp%", 1), new("Yds", 0), new("TD", 0), new("Int", 0)],
        t => [Rate(t("cmp"), t("att"), 100), t("pyd"), t("ptd"), t("int")]);

    private static readonly FootballColumns Rushing = new(
        [new("Car", 0), new("Yds", 0), new("TD", 0), new("Rec", 0)],
        t => [t("car"), t("ryd"), t("rtd"), t("rec")]);

    private static readonly FootballColumns Receiving = new(
        [new("Rec", 0), new("Yds", 0), new("TD", 0), new("Avg", 1)],
        t => [t("rec"), t("wyd"), t("wtd"), Rate(t("wyd"), t("rec"))]);

    private static readonly FootballColumns Defense = new(
        [new("Tkl", 0), new("Sacks", 1), new("Int", 0), new("FF", 0)],
        t => [t("tkl"), t("sk"), t("dint"), t("ff")]);

    private static FootballColumns ColumnsFor(string? position) => position switch
    {
        "QB" => Passing,
        "RB" or "HB" or "FB" => Rushing,
        "WR" or "TE" => Receiving,
        _ => Defense,
    };

    /// <summary>The football card for a player's printed seasons: the columns his position is known by, and a career line of totals.</summary>
    internal static FootballCardPayload FootballCard(string? position, IReadOnlyList<FootballLine> lines)
    {
        var columns = ColumnsFor(position);
        var seasons = lines.Select(l => new FootballCardSeason(l.Season, l.Games, columns.Values(key => l[key]))).ToList();
        var career = new FootballCardCareer(lines.Count, lines.Sum(l => l.Games), columns.Values(key => lines.Sum(l => l[key])));
        return new FootballCardPayload(columns.Columns, seasons, career);
    }

    /// <summary>Hits over at-bats, printed to three places: .287.</summary>
    private static double Average(double hits, double atBats) => atBats > 0 ? Math.Round(hits / atBats, 3) : 0;

    /// <summary>Earned runs per nine innings, from outs recorded (27 a game).</summary>
    private static double EarnedRunAverage(double earnedRuns, double outs) => outs > 0 ? Math.Round(earnedRuns * 27 / outs, 2) : 0;

    private static readonly FootballColumns Hitting = new(
        [new("H", 0), new("HR", 0), new("RBI", 0), new("AVG", 3)],
        t => [t("h"), t("hr"), t("rbi"), Average(t("h"), t("ab"))]);

    private static readonly FootballColumns Starting = new(
        [new("W", 0), new("L", 0), new("ERA", 2), new("SO", 0)],
        t => [t("w"), t("l"), EarnedRunAverage(t("er"), t("outs")), t("k")]);

    /// <summary>A reliever is known by his saves more than his losses.</summary>
    private static readonly FootballColumns Relieving = new(
        [new("W", 0), new("SV", 0), new("ERA", 2), new("SO", 0)],
        t => [t("w"), t("sv"), EarnedRunAverage(t("er"), t("outs")), t("k")]);

    /// <summary>
    /// The baseball card for a player's printed seasons: pitching columns for a pitcher (saves for a reliever), hitting
    /// for anyone else (a two-way player is printed as a hitter), and a career line of totals with the rates worked out
    /// from them.
    /// </summary>
    internal static FootballCardPayload BaseballCard(string? position, IReadOnlyList<FootballLine> lines)
    {
        var columns = position switch { "RP" => Relieving, "P" or "SP" => Starting, _ => Hitting };
        // A row's games are the more of games batted and games pitched; a pitcher who also pinch-ran or pinch-hit is
        // printed with his games pitched.
        int Games(FootballLine l) => columns == Hitting || l["pg"] <= 0 ? l.Games : (int)l["pg"];
        var seasons = lines.Select(l => new FootballCardSeason(l.Season, Games(l), columns.Values(key => l[key]))).ToList();
        var career = new FootballCardCareer(lines.Count, lines.Sum(Games), columns.Values(key => lines.Sum(l => l[key])));
        return new FootballCardPayload(columns.Columns, seasons, career);
    }

    private static readonly CardColumn[] SkaterColumns = [new("G", 0), new("A", 0), new("Pts", 0), new("+/-", 0)];
    private static readonly CardColumn[] GoalieColumns = [new("W", 0), new("GAA", 2), new("Sv%", 3), new("SO", 0)];

    /// <summary>
    /// The hockey card for a player's printed seasons: goals, assists, points and plus-minus for a skater, or wins,
    /// goals-against average, save percentage and shutouts for a goalie. The career averages are weighted by the
    /// games he started, since the card keeps no minutes or shots.
    /// </summary>
    internal static FootballCardPayload HockeyCard(string? position, IReadOnlyList<FootballLine> lines)
    {
        var goalie = position == "G";
        double[] Skater(Func<string, double> t) => [t("g"), t("a"), t("pts"), t("pm")];
        double[] Goalie(Func<string, double> t) => [t("w"), t("gaa"), t("svp"), t("so")];
        var values = goalie ? (Func<Func<string, double>, double[]>)Goalie : Skater;

        var seasons = lines.Select(l => new FootballCardSeason(l.Season, l.Games, values(key => l[key]))).ToList();
        double[] career;
        if (goalie)
        {
            var starts = lines.Sum(l => l["gs"]);
            double Weighted(string key, int decimals) =>
                starts > 0 ? Math.Round(lines.Sum(l => l[key] * l["gs"]) / starts, decimals) : 0;
            career = [lines.Sum(l => l["w"]), Weighted("gaa", 2), Weighted("svp", 3), lines.Sum(l => l["so"])];
        }
        else
        {
            career = Skater(key => lines.Sum(l => l[key]));
        }
        var careerLine = new FootballCardCareer(lines.Count, lines.Sum(l => l.Games), career);
        return new FootballCardPayload(goalie ? GoalieColumns : SkaterColumns, seasons, careerLine, SplitYears: true);
    }

    /// <summary>Well-known players with enough printed seasons, loaded once per request or import run.</summary>
    private async Task<List<int>> PoolAsync(int leagueId, CancellationToken ct)
    {
        if (_pools.TryGetValue(leagueId, out var cached)) return cached;

        // A football, baseball or hockey season is printed from its games and totals; a basketball one needs its scoring average.
        var code = await db.Leagues.Where(l => l.Id == leagueId).Select(l => l.Code).FirstOrDefaultAsync(ct);
        var football = code == LeagueCodes.Nfl;
        var rows = db.PlayerSeasonStats.AsNoTracking()
            .Where(s => s.Player!.LeagueId == leagueId && s.IsSeasonTotal && s.Games > 0);
        if (code == LeagueCodes.Nba) rows = rows.Where(s => s.PointsPerGame != null);
        var seasons = await rows
            .GroupBy(s => s.PlayerId)
            .Select(g => new { PlayerId = g.Key, Count = g.Select(s => s.Season).Distinct().Count() })
            .ToListAsync(ct);
        var eligible = seasons.Where(s => s.Count >= MinSeasons).Select(s => s.PlayerId).ToHashSet();

        var players = db.Players.AsNoTracking()
            .Where(p => p.LeagueId == leagueId && (p.ToYear == null || p.ToYear >= MinLastSeason));
        if (football)
        {
            players = players.Where(p => p.FromYear != null && p.FromYear >= NflMinFirstSeason
                                         && (p.Position == null || !ScoutingReportGame.NeverAnswers.Contains(p.Position)));
        }
        else if (code == LeagueCodes.Mlb)
        {
            players = players.Where(p => p.FromYear != null && p.FromYear >= MlbMinFirstSeason);
        }
        else if (code == LeagueCodes.Nhl)
        {
            // The card starts in 1979-80, so an earlier career would be printed with its first seasons missing.
            players = players.Where(p => p.FromYear != null && p.FromYear >= CareerPathGame.NhlMinFirstSeason);
        }
        var candidates = await players.Select(p => new { p.Id, p.Popularity }).ToListAsync(ct);

        var pool = candidates
            .Where(p => eligible.Contains(p.Id))
            .OrderByDescending(p => p.Popularity).ThenBy(p => p.Id)
            .Take(PoolSize)
            .Select(p => p.Id)
            .ToList();
        return _pools[leagueId] = pool;
    }
}
