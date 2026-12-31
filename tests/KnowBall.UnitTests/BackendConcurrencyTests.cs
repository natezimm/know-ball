using System.Data.Common;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using KnowBall.Application.Games;
using KnowBall.Application.Games.ScoutingReport;
using KnowBall.Domain;
using KnowBall.Infrastructure.Persistence;

namespace KnowBall.UnitTests;

/// <summary>Two requests or two processes writing at the same moment, and nightly work that must not grow with the site's age.</summary>
public class BackendConcurrencyTests
{
    /// <summary>Lets another writer in just before this context's first save, as a request that arrived a moment earlier would.</summary>
    private sealed class CompetingWrite(Func<Task> write) : SaveChangesInterceptor
    {
        private bool _ran;
        public override async ValueTask<InterceptionResult<int>> SavingChangesAsync(DbContextEventData eventData, InterceptionResult<int> result, CancellationToken ct = default)
        {
            if (!_ran)
            {
                _ran = true;
                await write();
            }
            return result;
        }
    }

    private sealed class ReadLog : DbCommandInterceptor
    {
        public List<string> Reads { get; } = [];
        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken ct = default)
        {
            Reads.Add(command.CommandText);
            return ValueTask.FromResult(result);
        }
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task A_quiz_move_sent_twice_at_once_returns_the_saved_round_both_times(bool advance)
    {
        using var testDb = new TestDb();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 12, 20, 17, 0, 0, TimeSpan.Zero));
        await using var first = testDb.NewContext();
        var service = new NumbersPlayService(first, clock);
        var round = JsonSerializer.SerializeToElement(await service.Daily("anon-1234", default));
        var id = round.GetProperty("Id").GetGuid();
        var question = round.GetProperty("current").GetProperty("id").GetString()!;
        var option = round.GetProperty("current").GetProperty("options")[0].GetProperty("id").GetString()!;
        var move = new NumbersMove(question, option, Guid.NewGuid(), 0);
        if (advance)
        {
            await service.Move("anon-1234", id, move, false, default);
            move = new NumbersMove(question, null, Guid.NewGuid(), 1);
        }

        await using var retry = testDb.NewContext(new CompetingWrite(() => service.Move("anon-1234", id, move, advance, default)));
        var state = JsonSerializer.SerializeToElement(await new NumbersPlayService(retry, clock).Move("anon-1234", id, move, advance, default));

        Assert.Equal(1, state.GetProperty("answeredCount").GetInt32());
        Assert.Equal(advance ? 1 : 0, state.GetProperty("Position").GetInt32());
        Assert.Equal(move.ExpectedRevision + 1, state.GetProperty("Revision").GetInt32());
    }

    [Fact]
    public async Task A_different_answer_sent_at_the_same_moment_is_still_refused()
    {
        using var testDb = new TestDb();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 12, 20, 17, 0, 0, TimeSpan.Zero));
        await using var first = testDb.NewContext();
        var service = new NumbersPlayService(first, clock);
        var round = JsonSerializer.SerializeToElement(await service.Daily("anon-1234", default));
        var id = round.GetProperty("Id").GetGuid();
        var question = round.GetProperty("current").GetProperty("id").GetString()!;
        NumbersMove Pick(int i) => new(question, round.GetProperty("current").GetProperty("options")[i].GetProperty("id").GetString()!, Guid.NewGuid(), 0);

        await using var other = testDb.NewContext(new CompetingWrite(() => service.Move("anon-1234", id, Pick(0), false, default)));
        var refused = await Assert.ThrowsAsync<NumbersFailure>(() => new NumbersPlayService(other, clock).Move("anon-1234", id, Pick(1), false, default));

        Assert.Equal(409, refused.Status);
    }

    [Fact]
    public async Task A_daily_made_while_the_queue_fills_does_not_cost_the_rest_of_the_queue()
    {
        using var world = new GameWorld();
        await using var db = world.Db.NewContext(new CompetingWrite(async () =>
        {
            // A visitor opens today's puzzle, which makes it, before the importer has saved its own.
            using var visitor = world.NewEngine();
            await visitor.Scheduler.GetOrCreateDailyAsync(visitor.Games.Find(ScoutingReportGame.GameSlug)!, GameWorld.Today, default);
        }));
        var scheduler = new PuzzleScheduler(db, new PuzzleCalendar(world.Clock), world.Clock, NullLogger<PuzzleScheduler>.Instance) { Random = new Random(7) };

        var made = await scheduler.FillQueueAsync(new ScoutingReportGame(db), 3, default);

        Assert.Equal(2, made);
        await using var check = world.Db.NewContext();
        var queued = await check.Puzzles.OrderBy(p => p.Date).ToListAsync();
        Assert.Equal([GameWorld.Today, GameWorld.Today.AddDays(1), GameWorld.Today.AddDays(2)], queued.Select(p => p.Date!.Value));
        Assert.Equal([1, 2, 3], queued.Select(p => p.Number!.Value));
        Assert.Equal(3, queued.Select(p => p.AnswerPlayerId).Distinct().Count());
    }

    [Fact]
    public async Task Filling_logos_reaches_every_daily_without_holding_them_all()
    {
        using var testDb = new TestDb();
        const int count = PuzzleLogoFiller.BatchSize * 2 + 1;
        await using (var seed = testDb.NewContext())
        {
            var nhl = new League { Code = "nhl", Name = "NHL", Sport = "Hockey" };
            seed.Teams.Add(new Team { League = nhl, ExternalId = "PHX", Abbreviation = "PHX", City = "Phoenix", Name = "Coyotes", LogoUrl = "https://logos/PHX.svg" });
            for (var i = 0; i < count; i++)
                seed.Puzzles.Add(new Puzzle { GameType = GameType.CareerPath, Status = PuzzleStatus.Scheduled, League = nhl, Date = new DateOnly(2026, 1, 1).AddDays(i),
                    PayloadJson = """{"stops":[{"team":"Phoenix Coyotes","abbreviation":"PHX"}]}""", SecretJson = "{}" });
            await seed.SaveChangesAsync();
        }

        await using var db = testDb.NewContext();
        Assert.Equal(count, await new PuzzleLogoFiller(db).FillAsync(default));

        // The nightly job goes on to fill every queue on this context, so puzzles left tracked stay in memory all night.
        Assert.Empty(db.ChangeTracker.Entries<Puzzle>());
        Assert.Equal(count, await db.Puzzles.CountAsync(p => p.PayloadJson.Contains("https://logos/PHX.svg")));
    }

    [Theory]
    [InlineData("""{"b": 2.50, "a": {"x": 1}}""", """{"a":{"x":1},"b":2.5}""", true)]
    [InlineData("""{"a": 1}""", """{"a":2}""", false)]
    [InlineData("""{"a": 1}""", """{"a":1,"b":0}""", false)]
    public void Season_stats_are_compared_by_value_not_by_how_they_are_written(string stored, string source, bool same) =>
        Assert.Equal(same, KnowBall.Application.Import.HistoryImportService.SameJson(stored, source));

    [Fact]
    public async Task Purging_practice_rounds_does_not_read_them_first()
    {
        using var world = new GameWorld();
        using (var engine = world.NewEngine())
        {
            var game = engine.Games.Find(ScoutingReportGame.GameSlug)!;
            var practice = await engine.Scheduler.CreatePracticeAsync(game, default);
            engine.Db.UserResults.Add(new UserResult { PuzzleId = practice!.Id, UserKey = "anon-1234", StartedAt = world.Clock.GetUtcNow() });
            await engine.Db.SaveChangesAsync();
        }
        world.Clock.Advance(TimeSpan.FromDays(8));
        var log = new ReadLog();
        await using var db = world.Db.NewContext(log);

        Assert.Equal(1, await new PuzzleScheduler(db, new PuzzleCalendar(world.Clock), world.Clock, NullLogger<PuzzleScheduler>.Instance).PurgePracticeAsync(TimeSpan.FromDays(7), default));

        Assert.DoesNotContain(log.Reads, sql => sql.Contains("SecretJson"));
        Assert.Equal(0, await db.UserResults.CountAsync()); // the progress saved against it goes too
    }
}
