using Microsoft.Net.Http.Headers;

namespace KnowBall.Api.Endpoints;

/// <summary>
/// How the API answers page addresses when it serves the built Angular app: browser safety headers on
/// every response, and the app shell for any page address, with a 404 status when the address starts
/// with no page the app has, so search engines do not file a typo as a copy of the home page.
/// </summary>
public static class SiteShell
{
    /// <summary>
    /// The first path segment of every page in web/know-ball/src/app/app.routes.ts, plus "" for home.
    /// Keep in step with the routes; StaticSiteTests checks the two match.
    /// </summary>
    public static readonly IReadOnlySet<string> PageSegments = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "", "about", "stats", "letter-jacket", "scouting-report", "career-path", "back-of-the-card", "team-photo",
        "numbers-dont-lie", "mockups",
        // Retired addresses the app sends home: the photo game and the old admin page.
        "whos-that", "admin",
    };

    public static bool IsPage(PathString path)
    {
        var value = path.Value ?? "";
        var first = value.TrimStart('/').Split('/', 2)[0];
        return PageSegments.Contains(first);
    }

    /// <summary>
    /// Headers that stop the site being framed, sniffed or handed powers it never uses. No full content
    /// security policy yet: Angular inlines its critical CSS with a script, which a strict policy would block.
    /// </summary>
    public static IApplicationBuilder UseSecurityHeaders(this IApplicationBuilder app) => app.Use((context, next) =>
    {
        context.Response.OnStarting(() =>
        {
            var headers = context.Response.Headers;
            headers[HeaderNames.XContentTypeOptions] = "nosniff";
            headers[HeaderNames.XFrameOptions] = "DENY";
            headers[HeaderNames.ContentSecurityPolicy] = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'";
            headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
            headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()";
            // Only over HTTPS (seen through nginx's X-Forwarded-Proto), so a local http run is never pinned.
            if (context.Request.IsHttps)
                headers[HeaderNames.StrictTransportSecurity] = "max-age=31536000";
            return Task.CompletedTask;
        });
        return next(context);
    });

    /// <summary>Sends index.html for a page address: 200 for a page the app has, 404 for anything else.</summary>
    public static IEndpointConventionBuilder MapSiteShell(this IEndpointRouteBuilder endpoints, string pattern) =>
        endpoints.MapFallback(pattern, async context =>
        {
            var env = context.RequestServices.GetRequiredService<IWebHostEnvironment>();
            var shell = env.WebRootFileProvider.GetFileInfo("index.html");
            context.Response.StatusCode = IsPage(context.Request.Path) ? StatusCodes.Status200OK : StatusCodes.Status404NotFound;
            context.Response.ContentType = "text/html; charset=utf-8";
            // The shell names the current scripts, so a browser checks for a new one each visit.
            context.Response.Headers.CacheControl = "no-cache";
            await context.Response.SendFileAsync(shell);
        });
}
