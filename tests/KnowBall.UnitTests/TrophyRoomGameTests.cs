using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using KnowBall.Application.Games;
using KnowBall.Application.Games.TrophyRoom;
using KnowBall.Application.Import;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

public class TrophyRoomGameTests : IDisposable
{
    private const string Me = "player-one-1234";
    private const string Slug = TrophyRoomGame.GameSlug;

    private readonly TestDb _db = new();
    private readonly FakeTimeProvider _clock = new(GameWorld.Start);
    private readonly Dictionary<string, int> _ids = [];

    public TrophyRoomGameTests()
    {
        using var ctx = _db.NewContext();
        var nba = new League { Code = "nba", Name = "NBA", Sport = "Basketball" };
        var mlb = new League { Code = "mlb", Name = "MLB", Sport = "Baseball" };
        Team Team(League league, string abbr, string city, string name, string? conference = null) =>
            new() { League = league, ExternalId = abbr, Abbreviation = abbr, City = city, Name = name, Conference = conference, LogoUrl = $"https://logos/{abbr}.svg" };
        var den = Team(nba, "DEN", "Denver", "Nuggets");
        var mem = Team(nba, "MEM", "Memphis", "Grizzlies");
        var sac = Team(nba, "SAC", "Sacramento", "Kings");
        var phi = Team(nba, "PHI", "Philadelphia", "76ers");
        var orl = Team(nba, "ORL", "Orlando", "Magic");
        var nyy = Team(mlb, "NYY", "New York", "Yankees", "AL");
        var hou = Team(mlb, "HOU", "Houston", "Astros", "AL");
        var lad = Team(mlb, "LAD", "Los Angeles", "Dodgers", "NL");
        ctx.Teams.AddRange(den, mem, sac, phi, orl, nyy, hou, lad);

        // 2022-23: a full shelf of four, one of them two trophies for one player.
        Add(ctx, nba, phi, "Joel Embiid", "C", 2022, [AwardTypes.Mvp], points: 33.1);
        Add(ctx, nba, mem, "Jaren Jackson Jr.", "F-C", 2022, [AwardTypes.DefensivePlayer]);
        Add(ctx, nba, orl, "Paolo Banchero", "F", 2022, [AwardTypes.Rookie]);
        Add(ctx, nba, sac, "De'Aaron Fox", "G", 2022, [AwardTypes.Clutch, AwardTypes.MostImproved]);
        // 2008-09: only three trophies, too thin to play.
        Add(ctx, nba, den, "Dwight Howard", "C", 2008, [AwardTypes.DefensivePlayer, AwardTypes.Mvp, AwardTypes.Rookie]);
        // 2026-27 is not over on the test's date, so its awards wait.
        Add(ctx, nba, den, "Nikola Jokic", "C", 2026, [AwardTypes.Mvp, AwardTypes.DefensivePlayer, AwardTypes.Rookie, AwardTypes.SixthMan]);
        // 1972-73: the NBA gave out only the MVP and Rookie of the Year. The ABA's two, filed under the NBA's types by
        // an older import, made four winners; filed as the ABA's own they are not on the shelf at all.
        var bos = Team(nba, "BOS", "Boston", "Celtics");
        var car = Team(nba, "CAR", "Carolina", "Cougars");
        Add(ctx, nba, bos, "Dave Cowens", "C", 1972, [AwardTypes.Mvp]);
        Add(ctx, nba, bos, "Bob McAdoo", "C", 1972, [AwardTypes.Rookie]);
        Add(ctx, nba, car, "Billy Cunningham", "F", 1972, [AwardTypes.Mvp]);
        Add(ctx, nba, car, "Brian Taylor", "G", 1972, [AwardTypes.Rookie]);
        Add(ctx, nba, car, "Artis Gilmore", "C", 1971, [AwardTypes.AbaMvp, AwardTypes.AbaRookie]);
        Add(ctx, nba, bos, "Kareem Abdul-Jabbar", "C", 1971, [AwardTypes.Mvp]);
        Add(ctx, nba, bos, "Sidney Wicks", "F", 1971, [AwardTypes.Rookie]);
        // An All-Star but no trophy: a miss.
        Add(ctx, nba, den, "Jamal Murray", "G", 2022, [AwardTypes.AllStar]);
        Add(ctx, nba, den, "Aaron Gordon", "F", 2022, []);

        // 2012 MLB: two MVPs and two Cy Youngs, one in each league; the Astros were still in the National League.
        Add(ctx, mlb, nyy, "Miguel Cabrera", "3B", 2012, [AwardTypes.Mvp], stats: """{"ab":622,"h":205,"hr":44,"rbi":139}""");
        Add(ctx, mlb, lad, "Buster Posey", "C", 2012, [AwardTypes.Mvp], stats: """{"ab":530,"h":178,"hr":24,"rbi":103}""");
        Add(ctx, mlb, nyy, "David Price", "SP", 2012, [AwardTypes.CyYoung], stats: """{"w":20,"l":5,"er":59,"outs":633,"k":205}""");
        Add(ctx, mlb, hou, "R.A. Dickey", "SP", 2012, [AwardTypes.CyYoung], stats: """{"w":20,"l":6,"er":71,"outs":701,"k":230}""");
        ctx.SaveChanges();
        foreach (var p in ctx.Players) _ids[p.FullName] = p.Id;
    }

    private static void Add(DbContext ctx, League league, Team team, string name, string position, int season, string[] awards, double points = 20, string stats = "{}")
    {
        var space = name.IndexOf(' ');
        var player = new Player
        {
            League = league, ExternalId = name.ToLowerInvariant().Replace(' ', '-'), FirstName = name[..space], LastName = name[(space + 1)..],
            FullName = name, NormalizedName = name.ToLowerInvariant(), Position = position, Popularity = 60,
            HeadshotUrl = $"https://heads/{name.Replace(' ', '-')}.png",
        };
        player.SeasonStats.Add(new PlayerSeasonStat { Season = season, Team = team, Games = 70, PointsPerGame = points, ReboundsPerGame = 10.2, AssistsPerGame = 4.2, StatsJson = stats });
        player.Stints.Add(new PlayerTeamStint { Team = team, StartSeason = season - 1, EndSeason = season + 1, Seasons = 3 });
        foreach (var a in awards) player.Awards.Add(new Award { Season = season, Type = a });
        ctx.Add(player);
    }

    private (GameService Service, Infrastructure.Persistence.TriviaDbContext Ctx) Engine(int seed = 1)
    {
        var ctx = _db.NewContext();
        var calendar = new PuzzleCalendar(_clock);
        var registry = new GameRegistry([new TrophyRoomGame(ctx)],
            Microsoft.Extensions.Options.Options.Create(new GameLeagueOptions { Leagues = "nba,nfl,mlb,nhl" }));
        var scheduler = new PuzzleScheduler(ctx, calendar, _clock, NullLogger<PuzzleScheduler>.Instance) { Random = new Random(seed) };
        return (new GameService(ctx, registry, scheduler, calendar, _clock), ctx);
    }

    private async Task<GameState> Daily(string league = "nba")
    {
        var (service, ctx) = Engine();
        using (ctx)
        {
            var outcome = await service.GetDailyAsync(Slug, Me, default, league);
            Assert.True(outcome.Ok, outcome.Error);
            return outcome.Result!;
        }
    }

    private async Task<GameState> Guess(int puzzleId, string name)
    {
        var (service, ctx) = Engine();
        using (ctx)
        {
            var outcome = await service.GuessAsync(Slug, puzzleId, _ids[name], Me, default);
            Assert.True(outcome.Ok, outcome.Error);
            return outcome.Result!;
        }
    }

    private static List<string> Shelf(GameState state) =>
        state.Payload["trophies"]!.AsArray().Select(t => $"{t!["short"]}{(t["group"] is { } g ? " " + g : "")}").ToList();

    [Fact]
    public async Task The_shelf_shows_the_season_and_its_trophies_but_no_names()
    {
        var state = await Daily();

        Assert.Equal((4, GameStatus.Playing), (state.MaxGuesses, state.Status));
        Assert.Equal(2022, state.Payload["season"]!.GetValue<int>());
        Assert.Equal(["MVP", "DPOY", "ROY", "MIP", "Clutch"], Shelf(state));
        Assert.Equal("Most Valuable Player", state.Payload["trophies"]![0]!["name"]!.GetValue<string>());
        var json = state.Payload.ToJsonString();
        Assert.DoesNotContain("Embiid", json);
        Assert.DoesNotContain("playerId", json, StringComparison.OrdinalIgnoreCase);
        Assert.Null(state.Answer);
        Assert.Equal(0, state.Clues!["open"]!.GetValue<int>());
        Assert.All(state.Clues["hints"]!.AsArray(), h => Assert.Empty(h!.AsObject()));
    }

    [Fact]
    public async Task One_name_fills_every_trophy_he_won_and_each_miss_opens_a_hint()
    {
        var state = await Daily();

        state = await Guess(state.PuzzleId, "De'Aaron Fox");
        Assert.True(state.Guesses[^1].Correct);
        Assert.Equal([3, 4], state.Guesses[^1].Feedback!["slots"]!.AsArray().Select(n => n!.GetValue<int>()));
        Assert.Equal("SAC", state.Guesses[^1].Feedback!["team"]!["abbreviation"]!.GetValue<string>());

        state = await Guess(state.PuzzleId, "Jamal Murray");
        Assert.True(state.Guesses[^1].IsMiss);
        var hint = state.Clues!["hints"]![0]!;
        Assert.Equal("PHI", hint["team"]!["abbreviation"]!.GetValue<string>());
        Assert.Null(hint["position"]);

        state = await Guess(state.PuzzleId, "Dwight Howard");
        Assert.Equal("C", state.Clues!["hints"]![0]!["position"]!.GetValue<string>());
        Assert.Null(state.Clues["hints"]![0]!["line"]);

        state = await Guess(state.PuzzleId, "Nikola Jokic");
        Assert.Equal("33.1 pts · 10.2 reb · 4.2 ast", state.Clues!["hints"]![0]!["line"]!.GetValue<string>());

        foreach (var name in new[] { "Joel Embiid", "Jaren Jackson Jr." }) state = await Guess(state.PuzzleId, name);
        Assert.Equal(GameStatus.Playing, state.Status);
        state = await Guess(state.PuzzleId, "Paolo Banchero");
        Assert.Equal(GameStatus.Won, state.Status);
        Assert.Equal(["Joel Embiid", "Jaren Jackson Jr.", "Paolo Banchero", "De'Aaron Fox", "De'Aaron Fox"],
            state.Answer!["winners"]!.AsArray().Select(w => w!["name"]!.GetValue<string>()));
        Assert.Equal("https://logos/PHI.svg", state.Answer["winners"]![0]!["team"]!["logoUrl"]!.GetValue<string>());
    }

    [Fact]
    public async Task Four_misses_lose_and_reveal_the_shelf()
    {
        var state = await Daily();
        foreach (var name in new[] { "Jamal Murray", "Dwight Howard", "Nikola Jokic", "Aaron Gordon" })
        {
            var (service, ctx) = Engine();
            using (ctx) state = (await service.GuessAsync(Slug, state.PuzzleId, _ids[name], Me, default)).Result ?? state;
        }

        Assert.Equal(GameStatus.Lost, state.Status);
        Assert.Equal(5, state.Answer!["winners"]!.AsArray().Count);
        Assert.Equal(3, state.Clues!["open"]!.GetValue<int>());
    }

    [Fact]
    public async Task A_baseball_award_with_a_winner_in_each_league_is_labelled_by_league()
    {
        var state = await Daily("mlb");

        Assert.Equal(["MVP AL", "MVP NL", "Cy Young AL", "Cy Young NL"], Shelf(state));
        state = await Guess(state.PuzzleId, "R.A. Dickey");
        Assert.Equal([3], state.Guesses[^1].Feedback!["slots"]!.AsArray().Select(n => n!.GetValue<int>()));
    }

    [Fact]
    public async Task An_NBA_shelf_never_holds_the_ABA_awards_or_a_season_they_padded_out()
    {
        for (var seed = 1; seed <= 25; seed++)
        {
            var (service, ctx) = Engine(seed);
            using (ctx)
            {
                var outcome = await service.StartPracticeAsync(Slug, default, "nba");
                Assert.True(outcome.Ok, outcome.Error);
                Assert.Equal(2022, outcome.Result!.Payload["season"]!.GetValue<int>());
            }
        }
    }

    /// <summary>The NHL and MLB imports read awards from before their first season with teams and stat lines.</summary>
    [Fact]
    public async Task A_season_with_no_teams_to_hint_at_is_never_a_shelf()
    {
        using (var ctx = _db.NewContext())
        {
            var nba = ctx.Leagues.Single(l => l.Code == "nba");
            foreach (var (name, type) in new[] { ("Old One", AwardTypes.Mvp), ("Old Two", AwardTypes.Rookie), ("Old Three", AwardTypes.DefensivePlayer), ("Old Four", AwardTypes.SixthMan) })
            {
                var player = new Player { League = nba, ExternalId = name, FullName = name, NormalizedName = name.ToLowerInvariant(), Position = "C", Popularity = 60 };
                player.Awards.Add(new Award { Season = 1960, Type = type });
                ctx.Add(player);
            }
            ctx.SaveChanges();
        }
        for (var seed = 1; seed <= 10; seed++)
        {
            var (service, ctx) = Engine(seed);
            using (ctx)
            {
                var outcome = await service.StartPracticeAsync(Slug, default, "nba");
                Assert.True(outcome.Ok, outcome.Error);
                Assert.Equal(2022, outcome.Result!.Payload["season"]!.GetValue<int>());
            }
        }
    }

    [Fact]
    public void A_shelf_counts_each_award_once_except_baseballs_one_per_league()
    {
        Assert.Equal(2, TrophyRoomGame.Trophies("nba", [AwardTypes.Mvp, AwardTypes.Mvp, AwardTypes.Rookie, AwardTypes.Rookie]));
        Assert.Equal(4, TrophyRoomGame.Trophies("mlb", [AwardTypes.Mvp, AwardTypes.Mvp, AwardTypes.CyYoung, AwardTypes.CyYoung]));
        Assert.Equal(6, TrophyRoomGame.Trophies("nfl", TrophyRoomGame.Football.Select(a => a.Type)));
    }

    [Fact]
    public void Seasons_count_once_every_award_is_given_out()
    {
        var december = new DateOnly(2026, 12, 4);
        var march = new DateOnly(2027, 3, 1);
        Assert.Equal((2025, 2025, 2026, 2025), (TrophyRoomGame.LastFinishedSeason("nba", december), TrophyRoomGame.LastFinishedSeason("nfl", december),
            TrophyRoomGame.LastFinishedSeason("mlb", december), TrophyRoomGame.LastFinishedSeason("nhl", december)));
        Assert.Equal((2025, 2025, 2026), (TrophyRoomGame.LastFinishedSeason("nba", march), TrophyRoomGame.LastFinishedSeason("nfl", new DateOnly(2026, 9, 10)),
            TrophyRoomGame.LastFinishedSeason("mlb", march)));
    }

    [Theory]
    [InlineData("nfl", "QB", """{"pyd":4031,"ptd":26,"int":5}""", "4,031 pass yds · 26 TD · 5 INT")]
    [InlineData("nfl", "RB", """{"ryd":2097,"rtd":12}""", "2,097 rush yds · 12 TD")]
    [InlineData("nfl", "TE", """{"wyd":1400,"wtd":10}""", "1,400 rec yds · 10 TD")]
    [InlineData("nfl", "LB", """{"tkl":48,"sk":15.5,"dint":2}""", "48 tkl · 15.5 sacks · 2 INT")]
    [InlineData("nfl", "S", """{"tkl":54,"sk":1,"dint":7}""", "54 tkl · 1 sack · 7 INT")]
    [InlineData("nfl", "OT", "{}", null)]
    // A stat he had none of is left out: a lineman's "0 INT" says nothing. A passer's is worth saying.
    [InlineData("nfl", "DE", """{"tkl":55,"sk":19,"dint":0}""", "55 tkl · 19 sacks")]
    [InlineData("nfl", "CB", """{"tkl":0,"sk":0,"dint":8}""", "8 INT")]
    [InlineData("nfl", "DT", """{"tkl":0,"sk":0,"dint":0}""", null)]
    [InlineData("nfl", "QB", """{"pyd":4031,"ptd":26,"int":0}""", "4,031 pass yds · 26 TD · 0 INT")]
    [InlineData("nfl", "LB", """{"tkl":100,"sk":0.5,"dint":10}""", "100 tkl · 0.5 sacks · 10 INT")]
    [InlineData("mlb", "SS", """{"ab":500,"h":146,"hr":0,"rbi":40}""", ".292 avg · 40 RBI")]
    [InlineData("mlb", "RP", """{"w":0,"l":3,"er":10,"outs":180,"k":90}""", "0–3 · 1.50 ERA · 90 K")]
    [InlineData("nhl", "G", """{"w":36,"gaa":2.37}""", "36 W · 2.37 GAA")]
    [InlineData("mlb", "SP", """{"w":19,"l":5,"er":55,"outs":587,"k":197}""", "19–5 · 2.53 ERA · 197 K")]
    [InlineData("mlb", "CF", """{"ab":500,"h":146,"hr":39,"rbi":102}""", ".292 avg · 39 HR · 102 RBI")]
    [InlineData("nhl", "C", """{"g":26,"a":62,"pts":88}""", "26 G · 62 A · 88 pts")]
    [InlineData("nhl", "G", """{"w":36,"gaa":2.37,"svp":0.915}""", "36 W · 2.37 GAA · .915")]
    public void The_stat_line_hint_reads_as_the_position_is_known(string league, string position, string stats, string? expected)
    {
        Assert.Equal(expected, TrophyRoomGame.Line(league, position, new PlayerSeasonStat { Season = 2020, StatsJson = stats }));
    }

    /// <summary>Dailies are queued a month ahead with their lines written, so the hint drops the empty stats too.</summary>
    [Fact]
    public void A_puzzle_queued_with_an_empty_stat_shows_its_line_without_it()
    {
        var team = new TrophyTeam("Houston", "Texans", "HOU", null);
        var secret = new TrophySecret("2014",
        [
            new TrophyWinner(1, "Pass Rusher", null, team, "DE", "78 tkl · 20.5 sacks · 0 INT"),
            new TrophyWinner(2, "Clean Passer", null, team, "QB", "4,031 pass yds · 26 TD · 0 INT"),
        ]);
        var clues = new TrophyRoomGame(null!).Clues(new Puzzle { SecretJson = GameJson.Write(secret) }, misses: 3, complete: false)!;
        Assert.Equal("78 tkl · 20.5 sacks", clues["hints"]![0]!["line"]!.GetValue<string>());
        Assert.Equal("4,031 pass yds · 26 TD · 0 INT", clues["hints"]![1]!["line"]!.GetValue<string>());
    }

    [Theory]
    // Robin Yount moved from shortstop to center field, and won his second MVP there.
    [InlineData("mlb", "SS", """{"ab":614,"fpos":{"CF":144,"DH":16},"pos":"CF"}""", "CF")]
    [InlineData("mlb", "SP", """{"pg":44,"gs":2,"outs":300,"fpos":{"P":44},"pos":"P"}""", "RP")]
    [InlineData("mlb", "RP", """{"pg":28,"gs":28,"outs":574,"fpos":{"P":28},"pos":"P"}""", "SP")]
    [InlineData("mlb", "TWP", """{"pg":23,"gs":23,"ab":497,"fpos":{"DH":133,"P":23},"pos":"DH"}""", "TWP")]
    [InlineData("mlb", "C", """{"ab":530}""", "C")]
    [InlineData("nba", "G-F", "{}", "G-F")]
    [InlineData("nba", null, "{}", null)]
    public void A_baseball_winners_position_is_the_one_he_played_that_season(string league, string? career, string stats, string? expected) =>
        Assert.Equal(expected, TrophyRoomGame.PositionThen(league, career, new PlayerSeasonStat { Season = 1989, StatsJson = stats }));

    [Fact]
    public void Each_league_has_a_shelf_of_at_least_the_minimum()
    {
        foreach (var league in new[] { "nba", "nfl", "mlb", "nhl" })
            Assert.True(TrophyRoomGame.ShelfOf(league).Count * (league == "mlb" ? 2 : 1) >= TrophyRoomGame.MinTrophies);
        Assert.Equal("Hart", TrophyRoomGame.ShelfOf("nhl")[0].Short);
    }

    public void Dispose()
    {
        _db.Dispose();
        GC.SuppressFinalize(this);
    }
}
