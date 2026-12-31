using System.Threading.RateLimiting;

namespace KnowBall.Api.Endpoints;

/// <summary>
/// Limits how many practice rounds of the daily games are made at once, across every visitor. A round is made on the
/// spot, and the per-address limit (<see cref="RateLimits.GamePractice"/>) does nothing about many visitors asking
/// together, so past <c>Games:PracticeAtOnce</c> (2; 0 turns this off) the next ones wait their turn, and once
/// <see cref="Waiting"/> are waiting the rest get a 503 at once.
/// </summary>
public sealed class PracticeGate(IConfiguration configuration) : IDisposable
{
    public const string AtOnceKey = "Games:PracticeAtOnce";
    private const int DefaultAtOnce = 2;
    /// <summary>How many requests may wait for a turn.</summary>
    public const int Waiting = 20;

    private readonly ConcurrencyLimiter? _limiter = configuration.GetValue(AtOnceKey, DefaultAtOnce) is > 0 and var atOnce
        ? new ConcurrencyLimiter(new ConcurrencyLimiterOptions
        {
            PermitLimit = atOnce, QueueLimit = Waiting, QueueProcessingOrder = QueueProcessingOrder.OldestFirst,
        })
        : null;

    /// <summary>A turn, held until disposed; null when this limit is off.</summary>
    public async ValueTask<RateLimitLease?> EnterAsync(CancellationToken ct) =>
        _limiter is null ? null : await _limiter.AcquireAsync(1, ct);

    public void Dispose() => _limiter?.Dispose();
}

public static class PracticeGateExtensions
{
    /// <summary>Makes this endpoint wait for a turn at the <see cref="PracticeGate"/>.</summary>
    public static RouteHandlerBuilder TakesPracticeTurn(this RouteHandlerBuilder endpoint) =>
        endpoint.AddEndpointFilter(async (context, next) =>
        {
            var http = context.HttpContext;
            using var turn = await http.RequestServices.GetRequiredService<PracticeGate>().EnterAsync(http.RequestAborted);
            if (turn is null or { IsAcquired: true }) return await next(context);
            http.Response.Headers.RetryAfter = "5";
            return Results.Json(new ApiError("Lots of practice rounds are being made right now. Please try again in a moment."),
                statusCode: StatusCodes.Status503ServiceUnavailable);
        });
}
