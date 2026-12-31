using KnowBall.Application.Import;
using KnowBall.Domain;
using KnowBall.Infrastructure;
using KnowBall.Infrastructure.Persistence;
using KnowBall.Infrastructure.Sources;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace KnowBall.IntegrationTests;

/// <summary>What importing twice, or two at once, does on the real database (Postgres when TRIVIA_TEST_POSTGRES is set).</summary>
[Collection(ApiCollection.Name)]
public sealed class ImportRepeatTests(ApiFactory factory) : IAsyncLifetime
{
    public Task InitializeAsync() => factory.EnsureHistoryAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    private async Task<ImportRun> ReloadAsync()
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return await scope.ServiceProvider.GetRequiredService<HistoryImportService>()
            .RunAsync(scope.ServiceProvider.GetRequiredService<HistorySourceResolver>().Get(BrefCsvSource.SourceName));
    }

    /// <summary>Postgres hands a season's stats back as it stores them, spaced and with the keys in its own order.</summary>
    [Fact]
    public async Task Reloading_the_same_history_changes_no_one()
    {
        // The seed roster ran since the last load, so the first reload may still have something to put back.
        Assert.Equal(ImportStatus.Succeeded, (await ReloadAsync()).Status);

        var again = await ReloadAsync();

        Assert.Equal((ImportStatus.Succeeded, 0, 0), (again.Status, again.PlayersInserted, again.PlayersUpdated));

        // The history alone moves traded players back to their old teams, and other tests play dailies made with the seed
        // roster on top (Pass It On linked two players by this season's team), so put the roster back.
        await using var scope = factory.Services.CreateAsyncScope();
        var roster = await scope.ServiceProvider.GetRequiredService<PlayerImportService>()
            .RunAsync(scope.ServiceProvider.GetRequiredService<PlayerSourceResolver>().Get("seed"));
        Assert.Equal(ImportStatus.Succeeded, roster.Status);
    }

    [Fact]
    public async Task A_second_import_waits_for_the_first_to_finish()
    {
        await using (var scope = factory.Services.CreateAsyncScope())
            if (!scope.ServiceProvider.GetRequiredService<TriviaDbContext>().Database.IsNpgsql()) return; // SQLite takes no lock
        var scopes = factory.Services.GetRequiredService<IServiceScopeFactory>();
        Task<ImportLock> Take(CancellationToken ct) => ImportLock.AcquireAsync(scopes, TimeProvider.System, NullLogger.Instance, ct);

        await using (await Take(default))
        {
            using var soon = new CancellationTokenSource(TimeSpan.FromSeconds(1));
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => Take(soon.Token));

            // An import that never finishes cannot hold up every night after it.
            await using var stuck = await ImportLock.AcquireAsync(scopes, TimeProvider.System, NullLogger.Instance, default, TimeSpan.Zero);
        }

        using var plenty = new CancellationTokenSource(TimeSpan.FromSeconds(4));
        await using var next = await Take(plenty.Token);
    }
}
