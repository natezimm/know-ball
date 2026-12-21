using Microsoft.Extensions.Options;
using KnowBall.Application.Warmup;

namespace KnowBall.Api;

/// <summary>The <c>Warmup</c> settings (docs/api.md).</summary>
public sealed class WarmupOptions
{
    /// <summary>Minutes between warm-ups. 0 turns the warm-up off, the one at start included.</summary>
    public int IntervalMinutes { get; set; } = 10;
}

/// <summary>
/// Runs <see cref="SiteWarmup"/> as soon as the API starts, so a deploy is warm before the first visitor, and then on a
/// timer, so a quiet spell never leaves the site cold. A warm-up that fails is logged; the next one still runs.
/// </summary>
public sealed class WarmupWorker(
    IServiceScopeFactory scopes,
    IOptions<WarmupOptions> options,
    TimeProvider clock,
    ILogger<WarmupWorker> logger) : BackgroundService
{
    private int _runs;

    /// <summary>How many warm-ups have finished since the API started.</summary>
    public int Runs => Volatile.Read(ref _runs);

    /// <summary>The latest finished warm-up, or null before the first.</summary>
    public WarmupReport? Last { get; private set; }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var minutes = options.Value.IntervalMinutes;
        if (minutes <= 0)
        {
            logger.LogInformation("Warm-up is off (Warmup:IntervalMinutes is {Minutes})", minutes);
            return;
        }

        // Let the host finish starting before the first run: ExecuteAsync begins while it is still starting.
        await Task.Yield();
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(minutes), clock);
        do
        {
            await RunOnceAsync(stoppingToken);
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task RunOnceAsync(CancellationToken ct)
    {
        try
        {
            await using var scope = scopes.CreateAsyncScope();
            var report = await scope.ServiceProvider.GetRequiredService<SiteWarmup>().RunAsync(ct);
            Last = report;
            if (report.Failed > 0)
                logger.LogWarning("Warm-up made {Steps} reads in {Ms} ms; {Failed} failed", report.Steps, (int)report.Elapsed.TotalMilliseconds, report.Failed);
            else
                logger.LogInformation("Warm-up made {Steps} reads in {Ms} ms", report.Steps, (int)report.Elapsed.TotalMilliseconds);
        }
        catch (Exception e) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(e, "Warm-up failed");
        }
        finally
        {
            Interlocked.Increment(ref _runs);
        }
    }
}
