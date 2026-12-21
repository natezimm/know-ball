using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.Extensions.DependencyInjection;
using KnowBall.Application.Import;
using KnowBall.Infrastructure;
using KnowBall.Infrastructure.Sources;

namespace KnowBall.IntegrationTests;

/// <summary>
/// Boots the real API against a throwaway database, runs the seed import the same way the
/// nightly importer does, and checks the endpoints the Angular app calls.
/// Uses SQLite by default; set TRIVIA_TEST_POSTGRES to a connection string to test against Postgres.
/// </summary>
public sealed class ApiFactory : WebApplicationFactory<Program>
{

    private readonly string _sqlitePath = Path.Combine(Path.GetTempPath(), $"trivia-test-{Guid.NewGuid():N}.db");
    private readonly SemaphoreSlim _historyLock = new(1, 1);
    private bool _historyLoaded;

    public ApiFactory()
    {
        // Environment variables sit above appsettings.json, and Program reads them while
        // registering services, so set them before the host is built.
        var pg = Environment.GetEnvironmentVariable("TRIVIA_TEST_POSTGRES");
        Environment.SetEnvironmentVariable("Database__Provider", pg is null ? "Sqlite" : "Postgres");
        Environment.SetEnvironmentVariable("ConnectionStrings__Trivia", pg ?? $"Data Source={_sqlitePath}");
        Environment.SetEnvironmentVariable("Sources__Bref__Directory", FindFixtures());
    }

    /// <summary>
    /// Loads the player history from tests/fixtures/bref (trimmed copies of the real files) and then
    /// the seed roster on top, the order the nightly job uses. Done once for the whole test run.
    /// </summary>
    public async Task EnsureHistoryAsync()
    {
        await _historyLock.WaitAsync();
        try
        {
            if (_historyLoaded) return;
            await using var scope = Services.CreateAsyncScope();
            var history = await scope.ServiceProvider.GetRequiredService<HistoryImportService>()
                .RunAsync(scope.ServiceProvider.GetRequiredService<HistorySourceResolver>().Get(BrefCsvSource.SourceName));
            Assert.Equal(KnowBall.Domain.ImportStatus.Succeeded, history.Status);

            var roster = await scope.ServiceProvider.GetRequiredService<PlayerImportService>()
                .RunAsync(scope.ServiceProvider.GetRequiredService<PlayerSourceResolver>().Get("seed"));
            Assert.Equal(KnowBall.Domain.ImportStatus.Succeeded, roster.Status);
            _historyLoaded = true;
        }
        finally
        {
            _historyLock.Release();
        }
    }

    private static string FindFixtures()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, "tests", "fixtures", "bref");
            if (Directory.Exists(candidate)) return candidate;
        }
        throw new DirectoryNotFoundException("tests/fixtures/bref");
    }

    // Every test request comes from the same (empty) address. Keep the shared suite from
    // exhausting request/gameplay budgets; rate-limit tests set their own small limits.
    protected override void ConfigureWebHost(IWebHostBuilder builder) => builder
        .UseEnvironment("Testing")
        .UseSetting("RateLimits:RequestsPerMinute", "0")
        // WarmupTests turns it on; elsewhere a warm-up at start would make dailies before a test loads its data.
        .UseSetting("Warmup:IntervalMinutes", "0")
        .UseSetting("LetterJacket:GamesPerMinute", "10000")
        .UseSetting("LetterJacket:GuessesPerMinute", "10000")
        .UseSetting("Games:GuessesPerMinute", "10000")
        .UseSetting("Games:PracticePerMinute", "10000")
        .UseSetting("Games:Leagues", "nba,nfl,mlb,nhl");

    private readonly SemaphoreSlim _nflLock = new(1, 1);
    private bool _nflLoaded;

    /// <summary>
    /// Loads the NFL from tests/fixtures/nflverse as of 1 November 2025 (the files cover 2023-25), history first and then
    /// the current rosters, as the nightly job does. Done once for the whole test run.
    /// </summary>
    public async Task EnsureNflAsync()
    {
        await _nflLock.WaitAsync();
        try
        {
            if (_nflLoaded) return;
            var options = Microsoft.Extensions.Options.Options.Create(new NflverseOptions
            {
                Directory = Path.Combine(Path.GetDirectoryName(FindFixtures())!, "nflverse"),
                FirstSeason = 2023,
                WeeklyFromSeason = 2024,
            });
            var asOf = new FixedClock(new DateTimeOffset(2025, 11, 1, 12, 0, 0, TimeSpan.Zero));

            await using var scope = Services.CreateAsyncScope();
            var history = await scope.ServiceProvider.GetRequiredService<HistoryImportService>().RunAsync(
                new NflverseHistorySource(new HttpClient(), options, asOf, Microsoft.Extensions.Logging.Abstractions.NullLogger<NflverseHistorySource>.Instance));
            Assert.Equal(KnowBall.Domain.ImportStatus.Succeeded, history.Status);
            var roster = await scope.ServiceProvider.GetRequiredService<PlayerImportService>().RunAsync(
                new NflverseRosterSource(new HttpClient(), options, asOf, Microsoft.Extensions.Logging.Abstractions.NullLogger<NflverseRosterSource>.Instance));
            Assert.Equal(KnowBall.Domain.ImportStatus.Succeeded, roster.Status);
            _nflLoaded = true;
        }
        finally
        {
            _nflLock.Release();
        }
    }

    private readonly SemaphoreSlim _mlbLock = new(1, 1);
    private bool _mlbLoaded;

    /// <summary>
    /// Loads the MLB from tests/fixtures/mlbstats as of 1 August 2025 (the files cover 2024-25), history first and then
    /// the 40-man rosters, as the nightly job does. Done once for the whole test run.
    /// </summary>
    public async Task EnsureMlbAsync()
    {
        await _mlbLock.WaitAsync();
        try
        {
            if (_mlbLoaded) return;
            var options = Microsoft.Extensions.Options.Options.Create(new MlbStatsOptions
            {
                Directory = Path.Combine(Path.GetDirectoryName(FindFixtures())!, "mlbstats"),
                FirstSeason = 2024,
                FirstDraft = 2024,
            });
            var asOf = new FixedClock(new DateTimeOffset(2025, 8, 1, 12, 0, 0, TimeSpan.Zero));

            await using var scope = Services.CreateAsyncScope();
            var history = await scope.ServiceProvider.GetRequiredService<HistoryImportService>().RunAsync(
                new MlbStatsHistorySource(new HttpClient(), options, asOf, Microsoft.Extensions.Logging.Abstractions.NullLogger<MlbStatsHistorySource>.Instance));
            Assert.Equal(KnowBall.Domain.ImportStatus.Succeeded, history.Status);
            var roster = await scope.ServiceProvider.GetRequiredService<PlayerImportService>().RunAsync(
                new MlbStatsRosterSource(new HttpClient(), options, asOf, Microsoft.Extensions.Logging.Abstractions.NullLogger<MlbStatsRosterSource>.Instance));
            Assert.Equal(KnowBall.Domain.ImportStatus.Succeeded, roster.Status);
            _mlbLoaded = true;
        }
        finally
        {
            _mlbLock.Release();
        }
    }

    private readonly SemaphoreSlim _nhlLock = new(1, 1);
    private bool _nhlLoaded;

    /// <summary>
    /// Loads the NHL from tests/fixtures/nhl as of 15 November 2025 (the files cover 1990-2025), history first and then
    /// today's rosters, as the nightly job does. Done once for the whole test run.
    /// </summary>
    public async Task EnsureNhlAsync()
    {
        await _nhlLock.WaitAsync();
        try
        {
            if (_nhlLoaded) return;
            var options = Microsoft.Extensions.Options.Options.Create(new NhlApiOptions
            {
                Directory = Path.Combine(Path.GetDirectoryName(FindFixtures())!, "nhl"),
                FirstSeason = 1990,
            });
            var asOf = new FixedClock(new DateTimeOffset(2025, 11, 15, 12, 0, 0, TimeSpan.Zero));

            await using var scope = Services.CreateAsyncScope();
            var history = await scope.ServiceProvider.GetRequiredService<HistoryImportService>().RunAsync(
                new NhlHistorySource(new HttpClient(), options, asOf, Microsoft.Extensions.Logging.Abstractions.NullLogger<NhlHistorySource>.Instance));
            Assert.Equal(KnowBall.Domain.ImportStatus.Succeeded, history.Status);
            var roster = await scope.ServiceProvider.GetRequiredService<PlayerImportService>().RunAsync(
                new NhlRosterSource(new HttpClient(), options, asOf, Microsoft.Extensions.Logging.Abstractions.NullLogger<NhlRosterSource>.Instance));
            Assert.Equal(KnowBall.Domain.ImportStatus.Succeeded, roster.Status);
            _nhlLoaded = true;
        }
        finally
        {
            _nhlLock.Release();
        }
    }

    private sealed class FixedClock(DateTimeOffset now) : TimeProvider
    {
        public override DateTimeOffset GetUtcNow() => now;
    }

    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        try { File.Delete(_sqlitePath); } catch { /* best effort */ }
    }
}

/// <summary>
/// One API instance for every test class. The factory configures the app through process-wide
/// environment variables, so two factories alive at once would trample each other's database path.
/// </summary>
[CollectionDefinition(Name)]
public sealed class ApiCollection : ICollectionFixture<ApiFactory>
{
    public const string Name = "api";
}

[Collection(ApiCollection.Name)]
public sealed class ApiTests : IAsyncLifetime
{
    private readonly ApiFactory _factory;
    private readonly HttpClient _client;

    public ApiTests(ApiFactory factory)
    {
        _factory = factory;
        _client = factory.CreateClient();
    }

    public async Task InitializeAsync()
    {
        await using var scope = _factory.Services.CreateAsyncScope();
        var source = scope.ServiceProvider.GetRequiredService<PlayerSourceResolver>().Get("seed");
        var run = await scope.ServiceProvider.GetRequiredService<PlayerImportService>().RunAsync(source);
        Assert.Equal(KnowBall.Domain.ImportStatus.Succeeded, run.Status);
    }

    public Task DisposeAsync() => Task.CompletedTask;

    [Fact]
    public async Task Search_finds_player_without_accents()
    {
        var results = await _client.GetFromJsonAsync<JsonElement>("/api/players/search?q=jokic");
        var first = results.EnumerateArray().First();
        Assert.Equal("Nikola Jokić", first.GetProperty("fullName").GetString());
        Assert.Equal("DEN", first.GetProperty("teamAbbreviation").GetString());
    }

    [Fact]
    public async Task Search_short_query_returns_empty_list()
    {
        var results = await _client.GetFromJsonAsync<JsonElement>("/api/players/search?q=l");
        Assert.Equal(0, results.GetArrayLength());
    }

    [Fact]
    public async Task Search_ranks_by_popularity()
    {
        var results = await _client.GetFromJsonAsync<JsonElement>("/api/players/search?q=le&limit=5");
        Assert.Equal("LeBron James", results.EnumerateArray().First().GetProperty("fullName").GetString());
    }

    [Fact]
    public async Task Latest_import_run_is_reported()
    {
        var run = await _client.GetFromJsonAsync<JsonElement>("/api/import-runs/latest");
        Assert.Equal("Succeeded", run.GetProperty("status").GetString());
        Assert.Equal("seed", run.GetProperty("source").GetString());
        Assert.Equal(30, run.GetProperty("teamsUpserted").GetInt32());
        Assert.False(run.TryGetProperty("error", out _));
        Assert.False(run.GetProperty("failed").GetBoolean());
    }

    [Fact]
    public async Task Summary_counts_teams_and_players()
    {
        var s = await _client.GetFromJsonAsync<JsonElement>("/api/stats/summary");
        // 30 from the seed alone; more once another test class has loaded the history and its former teams.
        Assert.True(s.GetProperty("teams").GetInt32() >= 30);
        Assert.True(s.GetProperty("activePlayers").GetInt32() >= 30);
    }

    [Fact]
    public async Task Health_is_ok()
    {
        var response = await _client.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }

    [Fact]
    public async Task Health_tells_search_engines_not_to_index_it()
    {
        var response = await _client.GetAsync("/health");
        Assert.Equal("noindex, nofollow", response.Headers.GetValues("X-Robots-Tag").Single());
    }

    [Fact]
    public async Task Cors_allows_the_angular_dev_server()
    {
        var request = new HttpRequestMessage(HttpMethod.Get, "/api/players/search?q=cu");
        request.Headers.Add("Origin", "http://localhost:4200");
        var response = await _client.SendAsync(request);
        Assert.Equal("http://localhost:4200", response.Headers.GetValues("Access-Control-Allow-Origin").Single());
    }
}
