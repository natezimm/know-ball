using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using KnowBall.Application;
using KnowBall.Application.Import;
using KnowBall.Infrastructure.Persistence;
using KnowBall.Infrastructure.Sources;

namespace KnowBall.Infrastructure;

public static class DependencyInjection
{
    /// <summary>
    /// Registers the database and data sources.
    /// Database:Provider = "Postgres" (default) or "Sqlite" (no Docker needed for quick local runs).
    /// </summary>
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration config)
    {
        var provider = config["Database:Provider"] ?? "Postgres";
        var connectionString = config.GetConnectionString("Trivia")
                               ?? throw new InvalidOperationException("ConnectionStrings:Trivia is not set.");

        services.AddDbContext<TriviaDbContext>(options =>
        {
            if (provider.Equals("Sqlite", StringComparison.OrdinalIgnoreCase))
                options.UseSqlite(connectionString);
            else
                options.UseNpgsql(connectionString, npgsql => npgsql
                        .MigrationsAssembly(typeof(TriviaDbContext).Assembly.FullName)
                        .ExecutionStrategy(dependencies => new BriefOutageRetryStrategy(dependencies)))
                    // Information by default, which the importer's log leaves out.
                    .ConfigureWarnings(w => w.Log((CoreEventId.ExecutionStrategyRetrying, LogLevel.Warning)));
        });
        services.AddScoped<ITriviaDb>(sp => sp.GetRequiredService<TriviaDbContext>());
        services.AddScoped<NumbersPlayService>();

        services.Configure<NbaStatsOptions>(config.GetSection("Sources:NbaStats"));
        services.Configure<SeedFileOptions>(config.GetSection("Sources:Seed"));
        services.Configure<EspnOptions>(config.GetSection("Sources:Espn"));
        services.Configure<BrefOptions>(config.GetSection("Sources:Bref"));
        services.Configure<WikidataOptions>(config.GetSection("Sources:Wikidata"));
        services.Configure<NflverseOptions>(config.GetSection("Sources:Nflverse"));
        services.Configure<NhlApiOptions>(config.GetSection("Sources:Nhl"));
        services.Configure<MlbStatsOptions>(config.GetSection("Sources:MlbStats"));
        services.Configure<SourceRetryOptions>(config.GetSection("Sources:Retry"));
        services.Configure<KnowBall.Application.Games.GameLeagueOptions>(config.GetSection("Games"));

        services.AddHttpClient<NbaStatsPlayerSource>((sp, http) =>
        {
            var opts = sp.GetRequiredService<IOptions<NbaStatsOptions>>().Value;
            http.BaseAddress = new Uri(opts.BaseUrl);
            // stats.nba.com rejects requests that don't look like they come from nba.com.
            http.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36");
            http.DefaultRequestHeaders.Referrer = new Uri("https://www.nba.com/");
            http.DefaultRequestHeaders.Add("Origin", "https://www.nba.com");
            http.DefaultRequestHeaders.Accept.ParseAdd("application/json");
        }).AddSourceResilience(sp => sp.GetRequiredService<IOptions<NbaStatsOptions>>().Value.TimeoutSeconds);

        services.AddHttpClient<EspnRosterSource>(http => http.DefaultRequestHeaders.Accept.ParseAdd("application/json"))
            .AddSourceResilience(sp => sp.GetRequiredService<IOptions<EspnOptions>>().Value.TimeoutSeconds);
        services.AddHttpClient<BrefCsvSource>()
            .AddSourceResilience(sp => sp.GetRequiredService<IOptions<BrefOptions>>().Value.TimeoutSeconds);
        services.AddHttpClient<WikidataCrosswalkSource>()
            .AddSourceResilience(sp => sp.GetRequiredService<IOptions<WikidataOptions>>().Value.TimeoutSeconds);

        services.AddHttpClient<NflverseHistorySource>()
            .AddSourceResilience(sp => sp.GetRequiredService<IOptions<NflverseOptions>>().Value.TimeoutSeconds);
        services.AddHttpClient<NflverseRosterSource>()
            .AddSourceResilience(sp => sp.GetRequiredService<IOptions<NflverseOptions>>().Value.TimeoutSeconds);

        static void AsNhlClient(IServiceProvider sp, HttpClient http)
        {
            http.DefaultRequestHeaders.Accept.ParseAdd("application/json");
            http.DefaultRequestHeaders.UserAgent.ParseAdd(sp.GetRequiredService<IOptions<NhlApiOptions>>().Value.UserAgent);
        }

        // The throttle sits inside the retries, so a retried request waits its turn too.
        services.AddSingleton<NhlThrottle>();
        services.AddTransient<NhlThrottleHandler>();
        services.AddHttpClient<NhlHistorySource>(AsNhlClient)
            .AddSourceResilience(sp => sp.GetRequiredService<IOptions<NhlApiOptions>>().Value.TimeoutSeconds)
            .AddHttpMessageHandler<NhlThrottleHandler>();
        services.AddHttpClient<NhlRosterSource>(AsNhlClient)
            .AddSourceResilience(sp => sp.GetRequiredService<IOptions<NhlApiOptions>>().Value.TimeoutSeconds)
            .AddHttpMessageHandler<NhlThrottleHandler>();
        services.AddHttpClient<MlbStatsHistorySource>(http => http.DefaultRequestHeaders.Accept.ParseAdd("application/json"))
            .AddSourceResilience(sp => sp.GetRequiredService<IOptions<MlbStatsOptions>>().Value.TimeoutSeconds);
        services.AddHttpClient<MlbStatsRosterSource>(http => http.DefaultRequestHeaders.Accept.ParseAdd("application/json"))
            .AddSourceResilience(sp => sp.GetRequiredService<IOptions<MlbStatsOptions>>().Value.TimeoutSeconds);

        services.AddScoped<IPlayerSource>(sp => sp.GetRequiredService<EspnRosterSource>());
        services.AddScoped<IPlayerSource>(sp => sp.GetRequiredService<NbaStatsPlayerSource>());
        services.AddScoped<IPlayerSource, SeedFilePlayerSource>();
        services.AddScoped<IPlayerSource>(sp => sp.GetRequiredService<NflverseRosterSource>());
        services.AddScoped<IPlayerSource>(sp => sp.GetRequiredService<MlbStatsRosterSource>());
        services.AddScoped<IPlayerSource>(sp => sp.GetRequiredService<NhlRosterSource>());
        services.AddScoped<PlayerSourceResolver>();
        services.AddScoped<IHistorySource>(sp => sp.GetRequiredService<BrefCsvSource>());
        services.AddScoped<IHistorySource>(sp => sp.GetRequiredService<NflverseHistorySource>());
        services.AddScoped<IHistorySource>(sp => sp.GetRequiredService<MlbStatsHistorySource>());
        services.AddScoped<IHistorySource>(sp => sp.GetRequiredService<NhlHistorySource>());
        services.AddScoped<HistorySourceResolver>();
        services.AddScoped<ICrosswalkSource>(sp => sp.GetRequiredService<WikidataCrosswalkSource>());

        return services;
    }
}

public sealed class PlayerSourceResolver(IEnumerable<IPlayerSource> sources)
{
    public IReadOnlyList<string> Names => sources.Select(s => s.Name).ToList();

    public IPlayerSource Get(string name) =>
        sources.FirstOrDefault(s => s.Name.Equals(name, StringComparison.OrdinalIgnoreCase))
        ?? throw new ArgumentException($"Unknown source '{name}'. Known sources: {string.Join(", ", Names)}");
}

public sealed class HistorySourceResolver(IEnumerable<IHistorySource> sources)
{
    public IHistorySource Get(string name) =>
        sources.FirstOrDefault(s => s.Name.Equals(name, StringComparison.OrdinalIgnoreCase))
        ?? throw new ArgumentException($"Unknown history source '{name}'. Known sources: {string.Join(", ", sources.Select(s => s.Name))}");
}
