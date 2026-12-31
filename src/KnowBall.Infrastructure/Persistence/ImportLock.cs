using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace KnowBall.Infrastructure.Persistence;

/// <summary>
/// Lets one import run at a time, across processes. The importer container imports when it starts and every night, and a
/// history reload is started by hand in a second process, often right after a deploy. Two imports of one league each
/// decide what to insert from what they read first, so the slower one fails on a duplicate row. A PostgreSQL advisory
/// lock makes the second wait. It belongs to a connection, so a process that dies lets go of it.
/// SQLite is for local runs by one person and takes no lock.
/// </summary>
public sealed class ImportLock : IAsyncDisposable
{
    /// <summary>Any fixed number; only this lock uses it in this database.</summary>
    private const long Key = 5_122_026_001;
    private static readonly TimeSpan Poll = TimeSpan.FromSeconds(5);
    /// <summary>Longer than any reload takes. Past it the other import has hung, and a night without puzzles would be worse than a clash.</summary>
    public static readonly TimeSpan LongestWait = TimeSpan.FromHours(2);

    private readonly AsyncServiceScope _scope;
    private readonly TriviaDbContext? _db;

    private ImportLock(AsyncServiceScope scope, TriviaDbContext? db)
    {
        _scope = scope;
        _db = db;
    }

    /// <summary>
    /// Takes the lock, waiting for an import that is already running to finish. After <paramref name="longestWait"/>
    /// (<see cref="LongestWait"/> unless given) it goes ahead without the lock, so one stuck import never stops the nights after it.
    /// </summary>
    public static async Task<ImportLock> AcquireAsync(IServiceScopeFactory scopes, TimeProvider clock, ILogger logger, CancellationToken ct, TimeSpan? longestWait = null)
    {
        var scope = scopes.CreateAsyncScope();
        try
        {
            var db = scope.ServiceProvider.GetRequiredService<TriviaDbContext>();
            if (!db.Database.IsNpgsql()) return new ImportLock(scope, null);

            // Held open until the lock is let go: the lock lasts as long as this connection.
            await db.Database.OpenConnectionAsync(ct);
            var started = clock.GetTimestamp();
            var waiting = false;
            while (!await db.Database.SqlQuery<bool>($"SELECT pg_try_advisory_lock({Key}) AS \"Value\"").SingleAsync(ct))
            {
                if (clock.GetElapsedTime(started) >= (longestWait ?? LongestWait))
                {
                    logger.LogError("Another import has held the lock for {Wait}; going ahead without it", longestWait ?? LongestWait);
                    await db.Database.CloseConnectionAsync();
                    return new ImportLock(scope, null);
                }
                if (!waiting) logger.LogInformation("Another import is running; this one starts when it finishes");
                waiting = true;
                await Task.Delay(Poll, clock, ct);
            }
            return new ImportLock(scope, db);
        }
        catch
        {
            await scope.DisposeAsync();
            throw;
        }
    }

    public async ValueTask DisposeAsync()
    {
        try
        {
            // The connection goes back to the pool, so the lock is given up by name rather than by closing it.
            if (_db is not null) await _db.Database.ExecuteSqlAsync($"SELECT pg_advisory_unlock({Key})");
        }
        catch (System.Data.Common.DbException)
        {
            // The connection was lost during the import, and the lock with it.
        }
        finally
        {
            await _scope.DisposeAsync();
        }
    }
}
