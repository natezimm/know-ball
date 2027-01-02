using System.Data.Common;
using System.IO;
using KnowBall.Application;
using KnowBall.Application.Games;
using KnowBall.Domain;
using KnowBall.Infrastructure;
using KnowBall.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;

namespace KnowBall.IntegrationTests;

/// <summary>
/// A real Postgres connection cut from the server's side, as a restart cuts it. SQLite has no connection to lose, so
/// these do nothing without TRIVIA_TEST_POSTGRES.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class DatabaseRetryTests(ApiFactory factory) : IAsyncLifetime
{
    private static readonly string? Postgres = Environment.GetEnvironmentVariable("TRIVIA_TEST_POSTGRES");

    public Task InitializeAsync() => Postgres is null ? Task.CompletedTask : factory.EnsureHistoryAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    /// <summary>The site's own services on connections with their own name, so cutting them disturbs no other test.</summary>
    private static ServiceProvider Site(string name, params IInterceptor[] interceptors)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Database:Provider"] = "Postgres",
            ["ConnectionStrings:Trivia"] = new NpgsqlConnectionStringBuilder(Postgres) { ApplicationName = name }.ConnectionString,
        }).Build();
        return new ServiceCollection().AddLogging().AddApplication().AddInfrastructure(config)
            .ConfigureDbContext<TriviaDbContext>(o => o.AddInterceptors(interceptors))
            .BuildServiceProvider();
    }

    private static async Task<int> CutAsync(string name)
    {
        await using var admin = new NpgsqlConnection(Postgres);
        await admin.OpenAsync();
        await using var cut = new NpgsqlCommand("SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE application_name = $1", admin)
            { Parameters = { new() { Value = name } } };
        return Convert.ToInt32(await cut.ExecuteScalarAsync());
    }

    /// <summary>Loses the reply to the first update: Postgres saved it, and the site never hears so.</summary>
    private sealed class LoseFirstUpdateReply : DbCommandInterceptor
    {
        public int Updates { get; private set; }
        public override ValueTask<int> NonQueryExecutedAsync(DbCommand command, CommandExecutedEventData eventData, int result, CancellationToken ct = default) =>
            command.CommandText.StartsWith("UPDATE") && Updates++ == 0
                ? throw new NpgsqlException("Exception while reading from stream", new EndOfStreamException())
                : ValueTask.FromResult(result);
    }

    [Fact]
    public async Task A_visitor_does_not_see_a_connection_that_was_cut()
    {
        if (Postgres is null) return;
        await using var site = Site("retry-read");
        await using (var warm = site.CreateAsyncScope())
            await warm.ServiceProvider.GetRequiredService<ITriviaDb>().Leagues.CountAsync();
        Assert.True(await CutAsync("retry-read") > 0);

        await using var scope = site.CreateAsyncScope();
        var state = await scope.ServiceProvider.GetRequiredService<GameService>().GetDailyAsync("career-path", "retry-" + Guid.NewGuid(), default);

        Assert.True(state.Ok, state.Error);
    }

    [Fact]
    public async Task A_guess_saved_just_before_the_connection_dropped_is_spent_once()
    {
        if (Postgres is null) return;
        var lose = new LoseFirstUpdateReply();
        await using var site = Site("retry-guess", lose);
        await using var scope = site.CreateAsyncScope();
        var service = scope.ServiceProvider.GetRequiredService<GameService>();
        var db = scope.ServiceProvider.GetRequiredService<TriviaDbContext>();
        var me = "retry-" + Guid.NewGuid();
        var puzzle = (await service.GetDailyAsync("scouting-report", me, default)).Result!.PuzzleId;
        var row = await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzle);
        var wrong = await db.Players.AsNoTracking().Where(p => p.LeagueId == row.LeagueId && p.IsActive && p.Id != row.AnswerPlayerId)
            .OrderBy(p => p.Id).Select(p => p.Id).Take(2).ToListAsync();
        Assert.True((await service.GuessAsync("scouting-report", puzzle, wrong[0], me, default, Guid.NewGuid())).Ok);

        var second = await service.GuessAsync("scouting-report", puzzle, wrong[1], me, default, Guid.NewGuid());

        Assert.True(second.Ok, second.Error);
        Assert.Equal(wrong, second.Result!.Guesses.Select(g => g.PlayerId));
        Assert.True(lose.Updates >= 2, "The update was not sent again.");
        Assert.Equal(1, await db.UserResults.CountAsync(r => r.UserKey == me));
    }

    private static Task<ImportLock> TakeTurn(IServiceProvider services, double seconds, TimeSpan? longestWait = null) =>
        ImportLock.AcquireAsync(services.GetRequiredService<IServiceScopeFactory>(), TimeProvider.System, NullLogger.Instance,
            new CancellationTokenSource(TimeSpan.FromSeconds(seconds)).Token, longestWait);

    [Fact]
    public async Task An_import_whose_lock_connection_was_cut_still_ends_cleanly()
    {
        if (Postgres is null) return;
        await using var site = Site("retry-lock");
        var turn = await TakeTurn(site, 4);
        Assert.True(await CutAsync("retry-lock") > 0);

        await turn.DisposeAsync();

        await using var next = await TakeTurn(factory.Services, 4);
    }

    [Fact]
    public async Task An_import_whose_lock_connection_was_cut_takes_its_turn_again()
    {
        if (Postgres is null) return;
        await using var site = Site("retry-turn");
        await using var turn = await TakeTurn(site, 4);
        Assert.True(await CutAsync("retry-turn") > 0);

        await turn.KeepAsync(default);
        await turn.KeepAsync(default); // still held, so nothing to do

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => TakeTurn(factory.Services, 1));
    }

    [Fact]
    public async Task An_import_waiting_its_turn_does_not_slip_in_after_an_outage()
    {
        if (Postgres is null) return;
        await using var site = Site("retry-first");
        await using var waiting = Site("retry-wait");
        await using var first = await TakeTurn(site, 4);
        var second = TakeTurn(waiting, 20);
        await Task.Delay(500); // it has asked once and is waiting to ask again
        Assert.True(await CutAsync("retry-first") > 0);
        Assert.True(await CutAsync("retry-wait") > 0);

        await Assert.ThrowsAnyAsync<NpgsqlException>(() => second);
    }
}
