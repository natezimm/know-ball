using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using KnowBall.Application.Games;
using KnowBall.Application.Games.BornAndRaised;
using KnowBall.Application.Games.CareerPath;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

public class BornAndRaisedGameTests : IDisposable
{
    private const string Me = "player-one-1234";
    private const string Slug = BornAndRaisedGame.GameSlug;

    private readonly TestDb _db = new();
    private readonly FakeTimeProvider _clock = new(GameWorld.Start);

    // Sixteen players born in sixteen states, best known first, and three the game must leave out.
    private static readonly (string Name, string? Place, double Lat, double Lon, string? Country)[] Born =
    [
        ("Akron Star", "Akron", 41.0814, -81.5185, "USA"),
        ("Capital Guard", "Washington, D.C.", 38.9072, -77.0369, "USA"),
        ("Windy Point", "Chicago", 41.8781, -87.6298, "USA"),
        ("Philly Wing", "Philadelphia", 39.9526, -75.1652, "USA"),
        ("Coast Big", "Los Angeles", 34.0522, -118.2437, "USA"),
        ("Peach Forward", "Atlanta", 33.749, -84.388, "USA"),
        ("Bayou Guard", "New Orleans", 29.9511, -90.0715, "USA"),
        ("Gateway Wing", "St. Louis", 38.627, -90.1994, "USA"),
        ("Emerald Center", "Seattle", 47.6062, -122.3321, "USA"),
        ("Lone Star", "Arlington", 32.7357, -97.1081, "USA"),
        ("Badger Point", "Oshkosh", 44.0247, -88.5426, "USA"),
        ("Pine Tree", "Newport", 44.8353, -69.2739, "USA"),
        ("Island Big", "Honolulu", 21.3069, -157.8583, "USA"),
        ("Tar Heel", "Salisbury", 35.6709, -80.4742, "USA"),
        ("Motor Wing", "Grand Rapids", 42.9634, -85.6681, "USA"),
        ("Palmetto Big", "Greenville", 34.8526, -82.394, "USA"),
        // Outside the fifty states and DC: a territory, another country, and one with no country but a point abroad.
        ("Island Legend", "Christiansted", 17.7466, -64.7035, "United States Virgin Islands"),
        ("Down Under", "Melbourne", -37.8136, 144.9631, "Australia"),
        ("North Star", "Toronto", 43.6532, -79.3832, null),
    ];

    public BornAndRaisedGameTests()
    {
        using var ctx = _db.NewContext();
        var nba = new League { Code = "nba", Name = "NBA", Sport = "Basketball" };
        ctx.Leagues.Add(nba);
        for (var i = 0; i < Born.Length; i++)
        {
            var b = Born[i];
            ctx.Players.Add(new Player
            {
                League = nba, ExternalId = $"p{i}", FirstName = b.Name.Split(' ')[0], LastName = b.Name.Split(' ')[1], FullName = b.Name,
                NormalizedName = b.Name.ToLowerInvariant(), BirthPlace = b.Place, BirthLatitude = b.Lat, BirthLongitude = b.Lon, Country = b.Country,
                // The three left out are the best known, so a pool that let them in would pick them.
                Popularity = i >= 16 ? 100 : 90 - i, FromYear = 2000 + i, ToYear = 2010 + i, Position = "G", College = "Tech",
                UpdatedAt = GameWorld.Start,
            });
        }
        // A player with no birthplace at all is never in the pool.
        ctx.Players.Add(new Player { League = nba, ExternalId = "none", FirstName = "No", LastName = "Place", FullName = "No Place", NormalizedName = "no place", Popularity = 100, UpdatedAt = GameWorld.Start });
        ctx.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private (GameService Service, PuzzleScheduler Scheduler, Infrastructure.Persistence.TriviaDbContext Ctx) Engine(int seed = 1)
    {
        var ctx = _db.NewContext();
        var calendar = new PuzzleCalendar(_clock);
        var registry = new GameRegistry([new BornAndRaisedGame(ctx), new CareerPathGame(ctx)]);
        var scheduler = new PuzzleScheduler(ctx, calendar, _clock, NullLogger<PuzzleScheduler>.Instance) { Random = new Random(seed) };
        return (new GameService(ctx, registry, scheduler, calendar, _clock), scheduler, ctx);
    }

    private static BornSecret Secret(Puzzle puzzle) => System.Text.Json.JsonSerializer.Deserialize<BornSecret>(puzzle.SecretJson,
        new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))!;

    private async Task<(GameService Service, GameState State, BornSecret Secret)> TodayAsync()
    {
        var (service, _, ctx) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        var puzzle = await ctx.Puzzles.AsNoTracking().SingleAsync(p => p.Id == state.PuzzleId);
        return (service, state, Secret(puzzle));
    }

    /// <summary>A state that is not this round's answer, and not one of the others given.</summary>
    private static string WrongFor(string answer, params string[] not) =>
        StateMap.Instance.States.Select(s => s.Code).First(c => c != answer && !not.Contains(c));

    [Theory]
    [InlineData(41.8781, -87.6298, "IL")]
    [InlineData(41.0814, -81.5185, "OH")]
    [InlineData(21.3069, -157.8583, "HI")]
    [InlineData(61.2181, -149.9003, "AK")]
    [InlineData(38.9072, -77.0369, "DC")]
    [InlineData(41.824, -71.4128, "RI")]
    [InlineData(40.6782, -73.9442, "NY")]
    // Just off the simplified Florida coast, as a beach town's point can be.
    [InlineData(25.79, -80.12, "FL")]
    public void Finds_the_state_a_birthplace_is_in(double lat, double lon, string code)
    {
        Assert.Equal(code, StateMap.Instance.Find(lat, lon)?.Code);
    }

    [Theory]
    [InlineData(43.6532, -79.3832)] // Toronto
    [InlineData(17.7466, -64.7035)] // St. Croix
    [InlineData(18.4655, -66.1057)] // San Juan
    [InlineData(-37.8136, 144.9631)] // Melbourne
    public void Finds_no_state_outside_the_fifty_and_DC(double lat, double lon)
    {
        Assert.Null(StateMap.Instance.Find(lat, lon));
    }

    [Fact]
    public void Has_every_state_and_DC_with_its_neighbours()
    {
        Assert.Equal(51, StateMap.Instance.States.Count);
        Assert.Equal(["IA", "IN", "KY", "MO", "WI"], StateMap.Instance["IL"]!.Neighbours);
        Assert.Empty(StateMap.Instance["HI"]!.Neighbours);
    }

    [Fact]
    public void Measures_miles_and_the_way_to_go()
    {
        // Chicago to New York is about 710 miles, to the east.
        var miles = StateMap.Miles(41.8781, -87.6298, 40.7128, -74.006);
        Assert.InRange(miles, 700, 725);
        Assert.Equal("east", StateMap.Direction(41.8781, -87.6298, 40.7128, -74.006));
        Assert.Equal("west", StateMap.Direction(40.7128, -74.006, 34.0522, -118.2437));
        Assert.Equal("southwest", StateMap.Direction(40.7128, -74.006, 33.749, -84.388));
        Assert.Equal("north", StateMap.Direction(30, -90, 45, -90));
    }

    [Fact]
    public async Task Picks_five_players_from_five_states_and_keeps_the_states_secret()
    {
        var (_, state, secret) = await TodayAsync();

        var players = state.Payload["players"]!.AsArray();
        Assert.Equal(BornAndRaisedGame.Rounds, players.Count);
        Assert.Equal(5, secret.Players.Select(p => p.State).Distinct().Count());
        Assert.DoesNotContain(secret.Players, p => p.Name is "Island Legend" or "Down Under" or "North Star" or "No Place");
        // Best known first.
        var names = players.Select(p => p!["name"]!.GetValue<string>()).ToList();
        Assert.Equal(secret.Players.Select(p => p.Name), names);
        Assert.DoesNotContain("state", state.Payload.ToJsonString(), StringComparison.OrdinalIgnoreCase);
        Assert.Null(state.Answer);
        Assert.Equal(10, state.MaxGuesses);
    }

    [Fact]
    public async Task Scores_two_for_a_first_try_one_for_a_second_and_none_after_two_misses()
    {
        var (service, state, secret) = await TodayAsync();
        var id = state.PuzzleId;
        var answers = secret.Players.Select(p => p.State).ToList();

        // Round 1: right first time.
        var s = (await service.GuessPlaceAsync(Slug, id, answers[0], Me, CancellationToken.None)).Result!;
        Assert.Equal(2, (int)s.Guesses[0].Feedback!["points"]!);
        Assert.Equal(answers[0], (string)s.Guesses[0].Feedback!["answer"]!["state"]!);
        // With the town's point, so the page can pin it on the map.
        Assert.Equal(secret.Players[0].Latitude, (double)s.Guesses[0].Feedback!["answer"]!["latitude"]!);
        Assert.Equal(secret.Players[0].Longitude, (double)s.Guesses[0].Feedback!["answer"]!["longitude"]!);
        Assert.Equal(secret.Players[0].PlayerId, s.Guesses[0].PlayerId);

        // Round 2: a miss tells how far and which way, then a hit for half.
        var wrong = WrongFor(answers[1]);
        s = (await service.GuessPlaceAsync(Slug, id, wrong.ToLowerInvariant(), Me, CancellationToken.None)).Result!;
        var miss = s.Guesses[1];
        Assert.False(miss.Correct);
        Assert.Equal(wrong, miss.Place);
        Assert.True((int)miss.Feedback!["miles"]! > 0);
        Assert.NotNull((string?)miss.Feedback["direction"]);
        Assert.Null(miss.Feedback["answer"]);
        s = (await service.GuessPlaceAsync(Slug, id, answers[1], Me, CancellationToken.None)).Result!;
        Assert.Equal(1, (int)s.Guesses[2].Feedback!["points"]!);

        // Round 3: two misses end it with nothing, and say where he was born.
        var first = WrongFor(answers[2]);
        await service.GuessPlaceAsync(Slug, id, first, Me, CancellationToken.None);
        s = (await service.GuessPlaceAsync(Slug, id, WrongFor(answers[2], first), Me, CancellationToken.None)).Result!;
        Assert.Equal(answers[2], (string)s.Guesses[4].Feedback!["answer"]!["state"]!);
        Assert.Equal(3, (int)s.Guesses[5 - 1].Feedback!["round"]! + 1);

        // Rounds 4 and 5 right first time: 2 + 1 + 0 + 2 + 2 = 7, a win.
        await service.GuessPlaceAsync(Slug, id, answers[3], Me, CancellationToken.None);
        Assert.Equal("playing", s.Status);
        s = (await service.GuessPlaceAsync(Slug, id, answers[4], Me, CancellationToken.None)).Result!;
        Assert.Equal("won", s.Status);
        Assert.Equal(5, s.Answer!["players"]!.AsArray().Count);

        var finished = await service.GuessPlaceAsync(Slug, id, answers[4], Me, CancellationToken.None);
        Assert.Equal(GameFailure.Conflict, finished.Failure);

        // Stats count the win at 7 points; the home page and recent results report points.
        var stats = (await service.GetStatsAsync(Me, CancellationToken.None)).Single(x => x.Game == Slug);
        Assert.Equal(1, stats.Wins);
        Assert.Equal(1, stats.Distribution[6]);
        Assert.Equal(7, stats.TotalPoints);
        Assert.Equal(7, (await service.GetTodayAsync(Me, CancellationToken.None)).Single(x => x.Game == Slug).Guesses);
        Assert.Equal(7, (await service.GetHistoryAsync(Me, CancellationToken.None)).Single().Guesses);
        Assert.Equal(7, (await service.GetArchiveAsync(Slug, Me, CancellationToken.None)).Result!.Single().Guesses);
    }

    [Fact]
    public async Task Loses_the_day_under_six_points_but_still_keeps_the_score()
    {
        var (service, state, secret) = await TodayAsync();
        GameState s = state;
        foreach (var answer in secret.Players.Select(p => p.State))
        {
            var first = WrongFor(answer);
            await service.GuessPlaceAsync(Slug, state.PuzzleId, first, Me, CancellationToken.None);
            s = (await service.GuessPlaceAsync(Slug, state.PuzzleId, WrongFor(answer, first), Me, CancellationToken.None)).Result!;
        }

        Assert.Equal("lost", s.Status);
        Assert.Equal(10, s.Guesses.Count);
        Assert.Equal(0, (await service.GetTodayAsync(Me, CancellationToken.None)).Single(x => x.Game == Slug).Guesses);
        var stats = (await service.GetStatsAsync(Me, CancellationToken.None)).Single(x => x.Game == Slug);
        Assert.Equal((1, 0, 0), (stats.Played, stats.Wins, stats.TotalPoints));
        // Only points games carry a points total.
        Assert.Null((await service.GetStatsAsync(Me, CancellationToken.None)).First(x => x.Game != Slug).TotalPoints);
    }

    [Fact]
    public async Task Says_when_a_miss_borders_the_right_state()
    {
        var (service, state, secret) = await TodayAsync();
        var answer = StateMap.Instance[secret.Players[0].State]!;
        var s = (await service.GuessPlaceAsync(Slug, state.PuzzleId, answer.Neighbours[0], Me, CancellationToken.None)).Result!;
        Assert.True((bool)s.Guesses[0].Feedback!["nextDoor"]!);
    }

    [Fact]
    public async Task Turns_away_an_unknown_state_a_repeat_and_a_player()
    {
        var (service, state, secret) = await TodayAsync();
        var id = state.PuzzleId;

        Assert.Equal("Pick a state on the map.", (await service.GuessPlaceAsync(Slug, id, "PR", Me, CancellationToken.None)).Error);
        var wrong = WrongFor(secret.Players[0].State);
        await service.GuessPlaceAsync(Slug, id, wrong, Me, CancellationToken.None);
        var again = await service.GuessPlaceAsync(Slug, id, wrong, Me, CancellationToken.None);
        Assert.Equal(GameFailure.Invalid, again.Failure);
        Assert.StartsWith("You already tried", again.Error);

        Assert.Equal(GameFailure.Invalid, (await service.GuessAsync(Slug, id, secret.Players[0].PlayerId, Me, CancellationToken.None)).Failure);
        Assert.Equal(GameFailure.Invalid, (await service.GuessPlaceAsync(CareerPathGame.GameSlug, id, "OH", Me, CancellationToken.None)).Failure);
    }

    [Fact]
    public async Task Answers_a_repeated_request_with_the_saved_guess()
    {
        var (service, state, secret) = await TodayAsync();
        var request = Guid.NewGuid();
        var first = (await service.GuessPlaceAsync(Slug, state.PuzzleId, secret.Players[0].State, Me, CancellationToken.None, request)).Result!;
        var again = (await service.GuessPlaceAsync(Slug, state.PuzzleId, secret.Players[0].State, Me, CancellationToken.None, request)).Result!;
        Assert.Single(first.Guesses);
        Assert.Single(again.Guesses);

        var other = await service.GuessPlaceAsync(Slug, state.PuzzleId, WrongFor(secret.Players[0].State), Me, CancellationToken.None, request);
        Assert.Equal(GameFailure.Conflict, other.Failure);
    }

    [Fact]
    public async Task Keeps_players_from_coming_round_again_on_the_next_days()
    {
        var (_, scheduler, ctx) = Engine();
        var game = new BornAndRaisedGame(ctx);
        var day1 = await scheduler.GetOrCreateDailyAsync(game, GameWorld.Today, CancellationToken.None);
        var day2 = await scheduler.GetOrCreateDailyAsync(game, GameWorld.Today.AddDays(1), CancellationToken.None);

        var first = Secret(day1!).Players.Select(p => p.PlayerId);
        var second = Secret(day2!).Players.Select(p => p.PlayerId);
        Assert.Empty(first.Intersect(second));
    }

    [Fact]
    public async Task Spreads_each_day_over_at_least_three_regions()
    {
        var (_, scheduler, ctx) = Engine();
        var game = new BornAndRaisedGame(ctx);
        // Two days: by the third, the six players still unused cover too few regions, and fresh players come before spread.
        for (var day = 0; day < 2; day++)
        {
            var puzzle = await scheduler.GetOrCreateDailyAsync(game, GameWorld.Today.AddDays(day), CancellationToken.None);
            var regions = Secret(puzzle!).Players.GroupBy(p => BornAndRaisedGame.RegionOf(p.State)).ToList();
            Assert.All(regions, r => Assert.True(r.Count() <= BornAndRaisedGame.MaxPerRegion, $"{r.Key}: {r.Count()}"));
            Assert.True(regions.Count >= 3);
        }
    }

    [Fact]
    public void Puts_every_state_and_dc_in_one_of_four_regions()
    {
        var regions = StateMap.Instance.States.Select(s => BornAndRaisedGame.RegionOf(s.Code)).ToList();
        Assert.DoesNotContain("", regions);
        Assert.Equal(4, regions.Distinct().Count());
    }

    [Fact]
    public async Task Has_an_mlb_edition_whose_towns_drop_the_state_the_record_adds()
    {
        await using (var setup = _db.NewContext())
        {
            var mlb = new League { Code = "mlb", Name = "MLB", Sport = "Baseball" };
            for (var i = 0; i < 8; i++)
            {
                var b = Born[i];
                setup.Players.Add(new Player
                {
                    League = mlb, ExternalId = $"m{i}", FirstName = "Ball", LastName = $"Player{i}", FullName = $"Ball Player{i}",
                    NormalizedName = $"ball player{i}", BirthPlace = $"{b.Place}, XX", BirthLatitude = b.Lat, BirthLongitude = b.Lon, Country = "USA",
                    Popularity = 50 - i, Position = "P", UpdatedAt = GameWorld.Start,
                });
            }
            await setup.SaveChangesAsync();
        }

        var (_, scheduler, ctx) = Engine();
        var game = new BornAndRaisedGame(ctx);
        Assert.Contains(LeagueCodes.Mlb, game.Leagues);
        var puzzle = await scheduler.GetOrCreateDailyAsync(game, GameWorld.Today, CancellationToken.None, LeagueCodes.Mlb);

        var players = Secret(puzzle!).Players;
        Assert.Equal(5, players.Count);
        Assert.All(players, p => Assert.StartsWith("Ball Player", p.Name));
        Assert.All(players, p => Assert.DoesNotContain(",", p.Place));
    }

    [Theory]
    [InlineData("Vineland, NJ", "Vineland")]
    [InlineData("Akron", "Akron")]
    [InlineData("Washington, D.C.", "Washington")]
    [InlineData(null, null)]
    [InlineData(" , NJ", null)]
    public void Keeps_the_town_alone(string? place, string? town) => Assert.Equal(town, BornAndRaisedGame.Town(place));

    [Fact]
    public async Task Makes_a_practice_round()
    {
        var (service, _, _) = Engine();
        var practice = (await service.StartPracticeAsync(Slug, CancellationToken.None)).Result!;
        Assert.True(practice.Practice);
        Assert.Equal(5, practice.Payload["players"]!.AsArray().Count);
    }
}
