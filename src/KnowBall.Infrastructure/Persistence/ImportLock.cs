using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace KnowBall.Infrastructure.Persistence;

/// <summary>
/// Lets one import run at a time, across processes. The importer container imports when it starts and every night, and a
/// history reload is started by hand in a second process, often right after a deploy. Two imports of one league each
/// decide what to insert from what they read first, so the slower one fails on a duplicate row. A PostgreSQL advisory
/// lock makes the second wait. It belongs to a connection, so a process that dies lets go of it, and
/// one whose connection is cut takes it again before its next league (<see cref="KeepAsync"/>).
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
    private readonly TriviaDbContext _db;
    private readonly TimeProvider _clock;
    private readonly ILogger _logger;
    private readonly TimeSpan _longestWait;
    private bool _held;

    private ImportLock(AsyncServiceScope scope, TimeProvider clock, ILogger logger, TimeSpan longestWait)
    {
        _scope = scope;
        _db = scope.ServiceProvider.GetRequiredService<TriviaDbContext>();
        _clock = clock;
        _logger = logger;
        _longestWait = longestWait;
    }

    /// <summary>
    /// Takes the lock, waiting for an import that is already running to finish. After <paramref name="longestWait"/>
    /// (<see cref="LongestWait"/> unless given) it goes ahead without the lock, so one stuck import never stops the nights after it.
    /// </summary>
    public static async Task<ImportLock> AcquireAsync(IServiceScopeFactory scopes, TimeProvider clock, ILogger logger, CancellationToken ct, TimeSpan? longestWait = null)
    {
        var turn = new ImportLock(scopes.CreateAsyncScope(), clock, logger, longestWait ?? LongestWait);
        try
        {
            if (turn._db.Database.IsNpgsql()) await turn.TakeAsync(ct);
            return turn;
        }
        catch
        {
            await turn._scope.DisposeAsync();
            throw;
        }
    }

    /// <summary>
    /// Takes the lock again if its connection was lost. The import's own queries are retried after a brief outage
    /// (<see cref="BriefOutageRetryStrategy"/>), so it would otherwise carry on without noticing that another may have started.
    /// Call it before each league.
    /// </summary>
    public async Task KeepAsync(CancellationToken ct)
    {
        if (!_held) return;
        try
        {
            // The lock lasts as long as this connection, so an answer on it means the lock is still held.
            await AskAsync("SELECT true", ct);
        }
        catch (Exception ex) when (ex is DbException or InvalidOperationException) // the second is what a connection already known to be closed answers
        {
            _logger.LogWarning("The import lock's connection was lost; taking the lock again");
            _held = false;
            await _db.Database.CloseConnectionAsync();
            await TakeAsync(ct);
        }
    }

    private async Task TakeAsync(CancellationToken ct)
    {
        // Held open until the lock is let go: the lock lasts as long as this connection.
        await _db.Database.OpenConnectionAsync(ct);
        var started = _clock.GetTimestamp();
        var waiting = false;
        while (!await AskAsync($"SELECT pg_try_advisory_lock({Key})", ct))
        {
            if (_clock.GetElapsedTime(started) >= _longestWait)
            {
                _logger.LogError("Another import has held the lock for {Wait}; going ahead without it", _longestWait);
                await _db.Database.CloseConnectionAsync();
                return;
            }
            if (!waiting) _logger.LogInformation("Another import is running; this one starts when it finishes");
            waiting = true;
            await Task.Delay(Poll, _clock, ct);
        }
        _held = true;
    }

    /// <summary>
    /// Asks on the lock's own connection, never again on a new one: a waiting import that reconnected after an outage
    /// would find the lock free while the import it waits for still runs.
    /// </summary>
    private async Task<bool> AskAsync(string sql, CancellationToken ct)
    {
        await using var command = _db.Database.GetDbConnection().CreateCommand();
        command.CommandText = sql;
        return await command.ExecuteScalarAsync(ct) is true;
    }

    public async ValueTask DisposeAsync()
    {
        try
        {
            // The connection goes back to the pool, so the lock is given up by name rather than by closing it.
            if (_held) await AskAsync($"SELECT pg_advisory_unlock({Key})", CancellationToken.None);
        }
        catch (Exception ex) when (ex is DbException or InvalidOperationException)
        {
            // The connection was lost during the import, and the lock with it.
        }
        finally
        {
            await _scope.DisposeAsync();
        }
    }
}
