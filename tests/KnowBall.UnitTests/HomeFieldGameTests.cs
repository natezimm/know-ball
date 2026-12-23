using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using KnowBall.Application.Games;
using KnowBall.Application.Games.BornAndRaised;
using KnowBall.Application.Games.CareerPath;
using KnowBall.Application.Games.HomeField;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

public class HomeFieldGameTests : IDisposable
{
    private const string Me = "player-one-1234";
    private const string Slug = HomeFieldGame.GameSlug;

    private readonly TestDb _db = new();
    private readonly FakeTimeProvider _clock = new(GameWorld.Start);

    public HomeFieldGameTests()
    {
        using var ctx = _db.NewContext();
        ctx.Leagues.AddRange(
            new League { Code = "nba", Name = "NBA", Sport = "Basketball" },
            new League { Code = "nfl", Name = "NFL", Sport = "Football" },
            new League { Code = "mlb", Name = "MLB", Sport = "Baseball" },
            new League { Code = "nhl", Name = "NHL", Sport = "Hockey" });
        ctx.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private (GameService Service, Infrastructure.Persistence.TriviaDbContext Ctx) Engine(HomeFieldGame? game = null, int seed = 1)
    {
        var ctx = _db.NewContext();
        var calendar = new PuzzleCalendar(_clock);
        var registry = new GameRegistry([game ?? new HomeFieldGame(), new CareerPathGame(ctx)],
            Options.Create(new GameLeagueOptions { Leagues = "nba,nfl,mlb,nhl" }));
        var scheduler = new PuzzleScheduler(ctx, calendar, _clock, NullLogger<PuzzleScheduler>.Instance) { Random = new Random(seed) };
        return (new GameService(ctx, registry, scheduler, calendar, _clock), ctx);
    }

    private static HomeFieldSecret Secret(Puzzle puzzle) => System.Text.Json.JsonSerializer.Deserialize<HomeFieldSecret>(puzzle.SecretJson,
        new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))!;

    private async Task<(GameService Service, GameState State, HomeFieldSecret Secret)> TodayAsync(string? league = null)
    {
        var (service, ctx) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None, league)).Result!;
        var puzzle = await ctx.Puzzles.AsNoTracking().SingleAsync(p => p.Id == state.PuzzleId);
        return (service, state, Secret(puzzle));
    }

    /// <summary>A pin at a point, as the page sends it.</summary>
    private static string Pin(double lat, double lon) => string.Create(CultureInfo.InvariantCulture, $"{lat:0.00},{lon:0.00}");

    private static string On(HomeFieldAnswer a) => Pin(a.Latitude, a.Longitude);

    [Fact]
    public void Ships_venues_in_every_league_each_inside_its_own_state()
    {
        var venues = HomeFieldGame.AllVenues;
        foreach (var league in new[] { "nba", "nfl", "mlb", "nhl" })
            Assert.True(venues.Count(v => v.League == league) >= 40, $"{league} has too few venues");
        foreach (var v in venues)
        {
            // The listed state is where the article's point lands: a wrong article or a typo shows up here. A venue on a
            // river border (Cincinnati's) can fall just across the simplified line, so the state next door also passes.
            var found = StateMap.Instance.Find(v.Latitude, v.Longitude);
            Assert.True(found is not null && (found.Code == v.State || found.Neighbours.Contains(v.State)),
                $"{v.Name} ({v.League}) at {v.Latitude},{v.Longitude} lands in {found?.Code}, not {v.State}");
            Assert.NotEmpty(v.Teams);
            Assert.True(v.To is null || v.To >= v.From, $"{v.Name} ends before it starts");
        }
        Assert.Equal(venues.Count, venues.Select(v => (v.League, v.Key)).Distinct().Count());
    }

    [Theory]
    [InlineData(0, 3)]
    [InlineData(40, 3)]
    [InlineData(40.5, 2)]
    [InlineData(120, 2)]
    [InlineData(299, 1)]
    [InlineData(301, 0)]
    public void Scores_a_pin_by_how_far_off_it_is(double miles, int points)
    {
        Assert.Equal(points, HomeFieldGame.PointsFor(miles));
    }

    [Theory]
    [InlineData("40.81,-74.07", 40.81, -74.07)]
    [InlineData(" 33.95 , -118.34 ", 33.95, -118.34)]
    public void Reads_a_pin(string place, double lat, double lon)
    {
        Assert.Equal((lat, lon), HomeFieldGame.ParsePin(place));
    }

    [Theory]
    [InlineData("IL")]
    [InlineData("40.81")]
    [InlineData("1,2,3")]
    [InlineData("91,0")]
    [InlineData("NaN,-74")]
    [InlineData("40.81;-74.07")]
    public void Turns_away_anything_that_is_not_a_pin(string place)
    {
        Assert.Null(HomeFieldGame.ParsePin(place));
    }

    [Fact]
    public async Task Picks_five_venues_with_old_and_new_and_keeps_where_they_are_secret()
    {
        var (_, state, secret) = await TodayAsync("nfl");
        Assert.Equal((Slug, "nfl", HomeFieldGame.MaxPoints), (state.Game, state.League, state.MaxGuesses));
        Assert.Equal(5, secret.Venues.Count);
        Assert.Equal(5, secret.Venues.Select(v => v.Name).Distinct().Count());
        Assert.True(secret.Venues.Count(v => v.To is null) >= HomeFieldGame.MinCurrent);
        Assert.True(secret.Venues.Count(v => v.To is not null) >= HomeFieldGame.MinFormer);
        // Still-used venues come first.
        Assert.Null(secret.Venues[0].To);
        Assert.All(secret.Venues.GroupBy(v => BornAndRaisedGame.RegionOf(v.State)), g => Assert.True(g.Count() <= HomeFieldGame.MaxPerRegion));

        var payload = state.Payload.ToJsonString();
        Assert.Contains(secret.Venues[0].Name, payload);
        Assert.DoesNotContain("latitude", payload);
        Assert.DoesNotContain("city", payload);
        Assert.Null(state.Answer);
    }

    [Fact]
    public async Task Scores_each_pin_and_says_where_the_venue_is()
    {
        var (service, state, secret) = await TodayAsync();
        var id = state.PuzzleId;
        var first = secret.Venues[0];

        var s = (await service.GuessPlaceAsync(Slug, id, On(first), Me, CancellationToken.None)).Result!;
        var f = s.Guesses[0].Feedback!;
        Assert.Equal((0, 3, true), ((int)f["round"]!, (int)f["points"]!, s.Guesses[0].Correct));
        Assert.InRange((int)f["miles"]!, 0, 1);
        Assert.Equal(first.City, (string?)f["answer"]!["city"]);
        Assert.Null(f["direction"]);
        Assert.Equal("playing", s.Status);

        // About 200 miles due south of the second venue scores 1, and says to go north.
        var second = secret.Venues[1];
        var south = second.Latitude - 2.9;
        if (StateMap.Instance.Find(south, second.Longitude) is null) south = second.Latitude + 2.9;
        s = (await service.GuessPlaceAsync(Slug, id, Pin(south, second.Longitude), Me, CancellationToken.None)).Result!;
        f = s.Guesses[1].Feedback!;
        Assert.Equal(1, (int)f["points"]!);
        Assert.Contains((string)f["direction"]!, new[] { "north", "south" });
        Assert.Equal(second.Name, (string?)f["answer"]!["name"]);
    }

    [Fact]
    public async Task Ends_the_day_after_five_pins_and_wins_at_nine()
    {
        var (service, state, secret) = await TodayAsync();
        var id = state.PuzzleId;
        GameState s = state;
        // Three right on, then two from across the country: 9 points.
        for (var i = 0; i < 5; i++)
        {
            var pin = i < 3 ? On(secret.Venues[i]) : FarFrom(secret.Venues[i]);
            s = (await service.GuessPlaceAsync(Slug, id, pin, Me, CancellationToken.None)).Result!;
        }
        Assert.Equal("won", s.Status);
        Assert.Equal(5, s.Answer!["venues"]!.AsArray().Count);
        Assert.Equal(GameFailure.Conflict, (await service.GuessPlaceAsync(Slug, id, On(secret.Venues[0]), Me, CancellationToken.None)).Failure);

        var stats = (await service.GetStatsAsync(Me, CancellationToken.None)).Single(x => x.Game == Slug && x.League == "nba");
        Assert.Equal((1, 1, 9), (stats.Played, stats.Wins, stats.TotalPoints));
        Assert.Equal(1, stats.Distribution[8]);
    }

    [Fact]
    public async Task Loses_a_day_under_nine_points()
    {
        var (service, state, secret) = await TodayAsync();
        GameState s = state;
        for (var i = 0; i < 5; i++)
            s = (await service.GuessPlaceAsync(Slug, state.PuzzleId, i < 2 ? On(secret.Venues[i]) : FarFrom(secret.Venues[i]), Me, CancellationToken.None)).Result!;
        Assert.Equal("lost", s.Status);
        Assert.Equal(6, s.Guesses.Sum(g => (int)g.Feedback!["points"]!));
    }

    [Fact]
    public async Task Turns_away_a_pin_off_the_map_or_in_Alaska_and_a_player_guess()
    {
        var (service, state, secret) = await TodayAsync();
        var id = state.PuzzleId;
        Assert.Equal("Drop a pin on the map.", (await service.GuessPlaceAsync(Slug, id, "OH", Me, CancellationToken.None)).Error);
        // Toronto, the Gulf of Mexico and Anchorage.
        foreach (var pin in new[] { "43.65,-79.38", "26.00,-90.00", "61.22,-149.90" })
            Assert.Equal("Drop the pin inside the lower 48 states.", (await service.GuessPlaceAsync(Slug, id, pin, Me, CancellationToken.None)).Error);
        Assert.Equal(GameFailure.Invalid, (await service.GuessAsync(Slug, id, 1, Me, CancellationToken.None)).Failure);
        Assert.Equal(GameFailure.Invalid, (await service.GiveUpAsync(Slug, id, Me, CancellationToken.None)).Failure);
        // Nothing was saved.
        Assert.Empty((await service.GetPuzzleAsync(Slug, id, Me, CancellationToken.None)).Result!.Guesses);
        _ = secret;
    }

    [Fact]
    public async Task Answers_a_repeated_request_with_the_saved_pin()
    {
        var (service, state, secret) = await TodayAsync();
        var request = Guid.NewGuid();
        var pin = On(secret.Venues[0]);
        await service.GuessPlaceAsync(Slug, state.PuzzleId, pin, Me, CancellationToken.None, request);
        var again = (await service.GuessPlaceAsync(Slug, state.PuzzleId, pin, Me, CancellationToken.None, request)).Result!;
        Assert.Single(again.Guesses);
        Assert.Equal(GameFailure.Conflict, (await service.GuessPlaceAsync(Slug, state.PuzzleId, "40.00,-100.00", Me, CancellationToken.None, request)).Failure);
    }

    [Fact]
    public async Task Matches_a_retried_pin_however_its_decimals_were_written()
    {
        var (service, state, _) = await TodayAsync();
        var request = Guid.NewGuid();
        var first = (await service.GuessPlaceAsync(Slug, state.PuzzleId, "40.00,-100.00", Me, CancellationToken.None, request)).Result!;
        Assert.Equal("40.00,-100.00", first.Guesses[0].Place);
        foreach (var same in new[] { "40.00,-100.00", "40,-100", "40.001,-99.999" })
            Assert.Single((await service.GuessPlaceAsync(Slug, state.PuzzleId, same, Me, CancellationToken.None, request)).Result!.Guesses);
    }

    [Fact]
    public async Task Avoids_venues_used_in_recent_days()
    {
        // Ten venues, three regions short: two days can be filled without a repeat, and must be.
        var venues = Enumerable.Range(0, 10).Select(i => new Venue("nba", $"Arena {i}", ["Team"], "Town", i % 2 == 0 ? "OH" : "TX",
            1990 + i, i < 5 ? null : 2000 + i, 40, -83)).ToList();
        var game = new HomeFieldGame(venues);
        var (service, ctx) = Engine(game);
        var today = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        _clock.Advance(TimeSpan.FromDays(1));
        (service, ctx) = Engine(game);
        var tomorrow = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        var names = await ctx.Puzzles.AsNoTracking().Where(p => p.Id == today.PuzzleId || p.Id == tomorrow.PuzzleId).Select(p => p.SecretJson).ToListAsync();
        var used = names.SelectMany(json => Secret(new Puzzle { SecretJson = json }).Venues.Select(v => v.Name)).ToList();
        Assert.Equal(10, used.Distinct().Count());
    }

    [Fact]
    public async Task Makes_practice_rounds_in_every_league()
    {
        var (service, _) = Engine();
        foreach (var league in new[] { "nba", "nfl", "mlb", "nhl" })
        {
            var practice = (await service.StartPracticeAsync(Slug, CancellationToken.None, league)).Result!;
            Assert.True(practice.Practice);
            Assert.Equal(5, practice.Payload["venues"]!.AsArray().Count);
        }
    }

    /// <summary>A pin on the far side of the country from a venue: no points.</summary>
    private static string FarFrom(HomeFieldAnswer venue) => venue.Longitude < -100 ? "40.00,-75.50" : "40.00,-121.50";
}
