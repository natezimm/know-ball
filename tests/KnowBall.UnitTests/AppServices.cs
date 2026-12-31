using System.Data.Common;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using KnowBall.Application;

namespace KnowBall.UnitTests;

/// <summary>
/// The application's services as the hosts register them, over a test database: a scope is one request, and what is
/// registered once for the process is shared between them.
/// </summary>
internal static class AppServices
{
    public static ServiceProvider Build(TestDb db, TimeProvider clock, params IInterceptor[] interceptors)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddOptions();
        services.AddApplication();
        services.AddSingleton(clock);
        services.AddScoped<ITriviaDb>(_ => db.NewContext(interceptors));
        return services.BuildServiceProvider();
    }

    /// <summary>Runs <paramref name="work"/> in a scope of its own, as a request would.</summary>
    public static async Task<TResult> RequestAsync<TService, TResult>(this ServiceProvider services, Func<TService, Task<TResult>> work) where TService : notnull
    {
        await using var scope = services.CreateAsyncScope();
        return await work(scope.ServiceProvider.GetRequiredService<TService>());
    }
}

/// <summary>Counts the queries whose SQL matches, to show what a request reads.</summary>
internal sealed class QueryCounter(Func<string, bool> matches) : DbCommandInterceptor
{
    private int _count;
    public int Count => _count;

    /// <summary>Reads of season lines beyond one team's one season. A MAX over the ids is only an index lookup.</summary>
    public static QueryCounter WholeLeagueLines() => new(sql =>
        sql.Contains("FROM \"PlayerSeasonStats\"") && !sql.Contains("MAX(") && !sql.Contains("\"Season\" = @"));

    /// <summary>Reads of many players' results, rather than one player's own.</summary>
    public static QueryCounter EveryonesResults() => new(sql =>
        sql.Contains("FROM \"UserResults\"") && !sql.Contains("\"UserKey\" = @"));

    public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
        DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
    {
        if (matches(command.CommandText)) Interlocked.Increment(ref _count);
        return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
    }
}
