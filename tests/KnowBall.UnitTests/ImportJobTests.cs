using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using KnowBall.Application;
using KnowBall.Application.Games;
using KnowBall.Application.Import;
using KnowBall.Domain;
using KnowBall.Importer;
using KnowBall.Infrastructure;
using KnowBall.Infrastructure.Persistence;

namespace KnowBall.UnitTests;

/// <summary>
/// The nightly job end to end, offline: the bundled seed rosters, the Basketball-Reference fixtures as the history, and
/// a SQLite file. Wikidata is replaced by a crosswalk that links no league, so nothing leaves the machine.
/// </summary>
public sealed class ImportJobTests : IDisposable
{
    private readonly string _dir = Directory.CreateTempSubdirectory("knowball-import-").FullName;

    public void Dispose()
    {
        Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
        Directory.Delete(_dir, recursive: true);
    }

    private async Task<ServiceProvider> ServicesAsync(Action<IServiceCollection>? configure = null)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Database:Provider"] = "Sqlite",
            ["ConnectionStrings:Trivia"] = $"Data Source={Path.Combine(_dir, "trivia.db")}",
            ["Sources:Bref:Directory"] = BrefCsvSourceTests.FixtureDirectory,
            ["Games:Leagues"] = "nba",
        }).Build();
        var services = new ServiceCollection();
        services.AddSingleton<IConfiguration>(config);
        services.AddLogging();
        services.AddApplication();
        services.AddInfrastructure(config);
        services.AddScoped<ICrosswalkSource, NoCrosswalk>();
        services.AddSingleton(Options.Create(new ImportOptions
        {
            Leagues = "nba", Source = "seed", MaxAttempts = 1, RetryDelaySeconds = 0, HistoryRefreshDays = 30, PuzzleDaysAhead = 3,
        }));
        services.AddSingleton<ImportJob>();
        configure?.Invoke(services);
        var provider = services.BuildServiceProvider();
        await DatabaseInitializer.InitializeAsync(provider);
        return provider;
    }

    private static async Task<T> InScope<T>(IServiceProvider services, Func<ITriviaDb, Task<T>> read)
    {
        await using var scope = services.CreateAsyncScope();
        return await read(scope.ServiceProvider.GetRequiredService<ITriviaDb>());
    }

    [Fact]
    public async Task A_night_loads_the_history_once_refreshes_rosters_and_queues_puzzles()
    {
        await using var services = await ServicesAsync();
        var job = services.GetRequiredService<ImportJob>();

        var first = await job.RunAsync(CancellationToken.None);
        Assert.Equal(ImportStatus.Succeeded, first.Status);
        var queued = await InScope(services, db => db.Puzzles.CountAsync(p => p.GameType == GameType.ScoutingReport && p.Status == PuzzleStatus.Scheduled));
        Assert.Equal(3, queued);

        // The second night finds the history fresh, so it is not loaded again, and the queue is already full.
        await job.RunAsync(CancellationToken.None);
        var history = await InScope(services, db => db.ImportRuns.CountAsync(r => r.Source == "bref"));
        Assert.Equal(1, history);
        Assert.Equal(queued, await InScope(services, db => db.Puzzles.CountAsync(p => p.GameType == GameType.ScoutingReport && p.Status == PuzzleStatus.Scheduled)));
        // Forced, it is loaded again.
        await job.RunAsync(CancellationToken.None, forceHistory: true);
        Assert.Equal(2, await InScope(services, db => db.ImportRuns.CountAsync(r => r.Source == "bref")));
    }

    [Fact]
    public async Task A_game_that_throws_does_not_stop_the_other_queues_or_the_clean_ups()
    {
        // Listed first, so every real game comes after it.
        await using var services = await ServicesAsync(s => s.Insert(0, ServiceDescriptor.Scoped<IGame, ThrowingGame>()));
        var job = services.GetRequiredService<ImportJob>();

        await job.RunAsync(CancellationToken.None);
        Assert.Equal(3, await InScope(services, db => db.Puzzles.CountAsync(p => p.GameType == GameType.ScoutingReport && p.Status == PuzzleStatus.Scheduled)));

        var practice = await InScope(services, async db =>
        {
            var league = await db.Leagues.SingleAsync(l => l.Code == "nba");
            var old = new Puzzle { GameType = GameType.ScoutingReport, Status = PuzzleStatus.Practice, LeagueId = league.Id, PayloadJson = "{}", SecretJson = "{}", CreatedAt = DateTimeOffset.UtcNow.AddDays(-30) };
            db.Puzzles.Add(old);
            await db.SaveChangesAsync();
            return old.Id;
        });
        await job.RunAsync(CancellationToken.None);
        Assert.False(await InScope(services, db => db.Puzzles.AnyAsync(p => p.Id == practice)));
    }

    private sealed class NoCrosswalk : ICrosswalkSource
    {
        public string Name => "none";
        public IReadOnlyCollection<string> Leagues => [];
        public Task<IReadOnlyList<CrosswalkEntry>> FetchAsync(string leagueCode, CancellationToken cancellationToken) => Task.FromResult<IReadOnlyList<CrosswalkEntry>>([]);
    }

    /// <summary>A generated game whose generator always fails, as a bug in a new game would.</summary>
    private sealed class ThrowingGame : IGame
    {
        public GameType Type => (GameType)999;
        public string Slug => "always-throws";
        public string Name => "Always Throws";
        public int MaxGuesses => 1;
        public bool IsGenerated => true;
        public bool IncludesRetired => false;
        public Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken) => throw new InvalidOperationException("generator bug");
        public Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken) => throw new NotSupportedException();
        public JsonNode? Clues(Puzzle puzzle, int misses, bool complete) => null;
        public JsonNode Reveal(Puzzle puzzle) => new JsonObject();
    }
}
