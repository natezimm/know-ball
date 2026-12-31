using Microsoft.EntityFrameworkCore.Storage;
using Npgsql.EntityFrameworkCore.PostgreSQL;

namespace KnowBall.Infrastructure.Persistence;

/// <summary>
/// Runs database work again when Postgres goes away for a moment, such as a restart: up to four times over about nine
/// seconds, then the error goes to the caller. A write can be run again after it was in fact saved and only its reply was lost,
/// so every write has to be safe to repeat: guesses are by request id (docs/adr/0004-idempotent-guesses.md), and unique
/// indexes hold the rest. A transaction opened by hand has to run inside <c>Database.CreateExecutionStrategy()</c>.
/// </summary>
public sealed class BriefOutageRetryStrategy(ExecutionStrategyDependencies dependencies)
    : NpgsqlRetryingExecutionStrategy(dependencies, Retries, LongestDelay, errorCodesToAdd: null)
{
    public const int Retries = 4;
    private static readonly TimeSpan LongestDelay = TimeSpan.FromSeconds(5);

    /// <summary>
    /// Not a timeout: a slow query or a full connection pool has already kept the visitor waiting, and asking again
    /// adds load to a database that is short of room.
    /// </summary>
    protected override bool ShouldRetryOn(Exception? exception) =>
        exception is not TimeoutException && exception?.InnerException is not TimeoutException && base.ShouldRetryOn(exception);
}
