using Microsoft.Extensions.Logging;
using KnowBall.Application.Games;
using KnowBall.Application.Players;

namespace KnowBall.Application.Warmup;

/// <summary>How one warm-up went: how many reads it made, how many failed, and how long it took.</summary>
public sealed record WarmupReport(int Steps, int Failed, TimeSpan Elapsed);

/// <summary>
/// Makes the reads a first visitor makes, so that visitor does not wait for them. On the small shared VM an idle site
/// goes cold: Postgres's pages and the process's own memory get pushed out, and the first home page after a quiet
/// spell took up to 30 s while the next one took half a second. The API runs this once at start (so a deploy is warm
/// before anyone arrives) and then every few minutes (<c>WarmupWorker</c>).
/// </summary>
/// <remarks>
/// Everything here only reads, under a player id no browser can send, so no result is ever saved. A daily that does
/// not exist yet is made, as the first visitor's request would make it. A step that fails is logged and counted, and
/// the rest still run.
/// </remarks>
public sealed class SiteWarmup(
    GameService games,
    GameRegistry registry,
    PlayerSearchService search,
    TimeProvider clock,
    ILogger<SiteWarmup> logger)
{
    /// <summary>The player id the warm-up reads as. Browsers send a UUID, and the API accepts nothing with spaces.</summary>
    public const string PlayerKey = "site warm-up";

    /// <summary>Two letters, as a guess box sends once someone starts typing.</summary>
    private const string SearchTerm = "jo";

    public async Task<WarmupReport> RunAsync(CancellationToken ct)
    {
        var started = clock.GetTimestamp();
        var steps = 0;
        var failed = 0;

        async Task Step(string name, Func<Task> read)
        {
            steps++;
            try
            {
                await read();
            }
            catch (Exception e) when (e is not OperationCanceledException || !ct.IsCancellationRequested)
            {
                failed++;
                logger.LogWarning(e, "Warm-up step {Step} failed", name);
            }
        }

        await Step("today", () => games.GetTodayAsync(PlayerKey, ct));
        foreach (var game in registry.All)
        foreach (var league in registry.LeaguesOf(game))
            await Step($"{game.Slug} {league}", () => games.GetDailyAsync(game.Slug, PlayerKey, ct, league));
        foreach (var league in registry.All.SelectMany(registry.LeaguesOf).Distinct())
        {
            await Step($"search {league}", () => search.SearchAsync(SearchTerm, league, cancellationToken: ct));
            await Step($"search {league} with retired players", () => search.SearchAsync(SearchTerm, league, includeInactive: true, cancellationToken: ct));
        }

        return new WarmupReport(steps, failed, clock.GetElapsedTime(started));
    }
}
