using System.Net;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using KnowBall.Api;
using KnowBall.Application.Warmup;

namespace KnowBall.IntegrationTests;

/// <summary>The warm-up the API runs at start and on a timer, so the first visitor never meets a cold site.</summary>
[Collection(ApiCollection.Name)]
public sealed class WarmupTests(ApiFactory factory)
{
    private static WarmupWorker Worker(IServiceProvider services) =>
        services.GetServices<IHostedService>().OfType<WarmupWorker>().Single();

    [Fact]
    public async Task The_api_warms_up_as_soon_as_it_starts()
    {
        await factory.EnsureHistoryAsync();
        await using var warm = factory.WithWebHostBuilder(b => b.UseSetting("Warmup:IntervalMinutes", "10"));
        warm.CreateClient().Dispose(); // starts the host

        var worker = Worker(warm.Services);
        var deadline = DateTime.UtcNow.AddSeconds(60);
        while (worker.Runs == 0 && DateTime.UtcNow < deadline) await Task.Delay(100);

        Assert.Equal(1, worker.Runs);
        Assert.NotNull(worker.Last);
        Assert.True(worker.Last.Steps > 10, $"Only {worker.Last.Steps} reads");
        Assert.Equal(0, worker.Last.Failed);
    }

    [Fact]
    public async Task An_interval_of_zero_turns_the_warm_up_off()
    {
        // The shared factory sets Warmup:IntervalMinutes to 0.
        using var client = factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/health")).StatusCode);
        await Task.Delay(500);

        Assert.Equal(0, Worker(factory.Services).Runs);
    }

    [Fact]
    public async Task No_browser_can_send_the_warm_up_player_id()
    {
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Anon-Id", SiteWarmup.PlayerKey);

        var response = await client.GetAsync("/api/me/today");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }
}
