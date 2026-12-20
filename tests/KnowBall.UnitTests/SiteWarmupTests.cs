using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using KnowBall.Application.Games;
using KnowBall.Application.Players;
using KnowBall.Application.Warmup;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

public class SiteWarmupTests : IDisposable
{
    private readonly GameWorld _world = new();

    private SiteWarmup Warmup(GameWorld.Engine engine) =>
        new(engine.Service, engine.Games, new PlayerSearchService(engine.Db, _world.Clock), _world.Clock, NullLogger<SiteWarmup>.Instance);

    [Fact]
    public async Task A_warm_up_makes_todays_puzzles_and_reads_them_without_leaving_a_result()
    {
        using var engine = _world.NewEngine();

        var report = await Warmup(engine).RunAsync(default);

        // The home page list, each game's daily (Scouting Report, Career Path, Back of the Card) and two NBA searches.
        Assert.Equal((6, 0), (report.Steps, report.Failed));
        await using var ctx = _world.Db.NewContext();
        var today = await ctx.Puzzles.Where(p => p.Status == PuzzleStatus.Scheduled && p.Date == GameWorld.Today)
            .Select(p => p.GameType).ToListAsync();
        Assert.Equal(new[] { GameType.ScoutingReport, GameType.CareerPath, GameType.BackOfTheCard }.Order(), today.Order());
        Assert.Empty(await ctx.UserResults.ToListAsync());
    }

    [Fact]
    public async Task A_warm_up_covers_every_live_league()
    {
        using var engine = _world.NewEngine(leagues: "nba,nfl,mlb,nhl");

        var report = await Warmup(engine).RunAsync(default);

        // The world's three games come in every league here, and each league gets two searches.
        var editions = engine.Games.All.Sum(g => engine.Games.LeaguesOf(g).Count);
        Assert.Equal(1 + editions + 2 * 4, report.Steps);
    }

    [Fact]
    public async Task A_step_that_throws_is_counted_and_the_rest_still_run()
    {
        using var engine = _world.NewEngine();
        await engine.Db.DisposeAsync();

        var report = await Warmup(engine).RunAsync(default);

        // With the context gone every step fails, but the warm-up itself never throws.
        Assert.Equal((6, 6), (report.Steps, report.Failed));
    }

    public void Dispose() => _world.Dispose();
}
