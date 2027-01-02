using System.IO;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Npgsql;
using KnowBall.Infrastructure.Persistence;

namespace KnowBall.UnitTests;

/// <summary>What a database connection lost for a moment costs: nothing the player or the nightly run can see.</summary>
public class DatabaseRetryTests
{
    /// <summary>What Npgsql throws when Postgres goes away mid-command.</summary>
    private static NpgsqlException Dropped() => new("Exception while reading from stream", new EndOfStreamException());

    private sealed class DropFirstSave : SaveChangesInterceptor
    {
        public int Saves { get; private set; }
        public override ValueTask<int> SavedChangesAsync(SaveChangesCompletedEventData eventData, int result, CancellationToken ct = default) =>
            Saves++ == 0 ? throw Dropped() : ValueTask.FromResult(result);
    }

    [Fact]
    public async Task A_quiz_queue_whose_connection_drops_is_filled_again_from_the_start()
    {
        using var fixture = new TestDb();
        using var pool = QuizScheduleTests.Pool();
        var start = new DateOnly(2026, 11, 1);
        string id;
        await using (var seed = fixture.NewContext())
            id = (await new NumbersContentStore(seed, TimeProvider.System).ImportAsync(pool.RootElement.GetRawText())).Id;

        var drop = new DropFirstSave();
        await using var db = fixture.NewRetryingContext(d => new BriefOutageRetryStrategy(d), drop);
        var made = await new NumbersQueue(db, TimeProvider.System).FillAsync(id, start, start, 3);

        Assert.Equal((3, 2), (made, drop.Saves));
        await using var check = fixture.NewContext();
        Assert.Equal([start, start.AddDays(1), start.AddDays(2)], await check.NumbersQuizzes.OrderBy(q => q.Date).Select(q => q.Date).ToListAsync());
    }

    public static TheoryData<Exception, int> Failures => new()
    {
        { Dropped(), 2 },
        { new PostgresException("terminating connection due to administrator command", "FATAL", "FATAL", PostgresErrorCodes.AdminShutdown), 2 },
        { new PostgresException("the database system is starting up", "FATAL", "FATAL", PostgresErrorCodes.CannotConnectNow), 2 },
        // Asking again would only add load, or fail the same way.
        { new NpgsqlException("The connection pool has been exhausted", new TimeoutException()), 1 },
        { new TimeoutException(), 1 },
        { new PostgresException("duplicate key value", "ERROR", "ERROR", PostgresErrorCodes.UniqueViolation), 1 },
    };

    [Theory]
    [MemberData(nameof(Failures))]
    public async Task Only_a_brief_outage_is_tried_again(Exception failure, int tries)
    {
        using var fixture = new TestDb();
        await using var db = fixture.NewRetryingContext(d => new BriefOutageRetryStrategy(d));
        var ran = 0;

        var error = await Record.ExceptionAsync(() => db.Database.CreateExecutionStrategy().ExecuteAsync(() =>
            ran++ == 0 ? Task.FromException(failure) : Task.CompletedTask));

        Assert.Equal(tries, ran);
        Assert.Same(tries == 1 ? failure : null, error);
    }
}
