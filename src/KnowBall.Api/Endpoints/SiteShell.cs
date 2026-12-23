using System.Collections.Concurrent;
using System.Net;
using System.Text.RegularExpressions;
using Microsoft.Net.Http.Headers;

namespace KnowBall.Api.Endpoints;

/// <summary>
/// How the API answers page addresses when it serves the built Angular app: browser safety headers on
/// every response, and the app shell for any page address, with a 404 status when the address starts
/// with no page the app has, so search engines do not file a typo as a copy of the home page.
/// </summary>
public static partial class SiteShell
{
    /// <summary>
    /// The first path segment of every page in web/know-ball/src/app/app.routes.ts, plus "" for home.
    /// Keep in step with the routes; StaticSiteTests checks the two match.
    /// </summary>
    public static readonly IReadOnlySet<string> PageSegments = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "", "about", "stats", "letter-jacket", "scouting-report", "career-path", "back-of-the-card", "team-photo",
        "pass-it-on", "trophy-room", "wrong-locker", "draft-class", "born-and-raised", "who-had-more", "home-field", "both-benches", "numbers-dont-lie", "mockups",
        // Retired addresses the app sends home: the photo game and the old admin page.
        "whos-that", "admin",
    };

    /// <summary>A game page's link preview: social sites read these tags without running the app, so the server sets them.</summary>
    public sealed record SharePreview(string Title, string Description, string Image);

    private const string Origin = "https://knowball.nathanzimmerman.com";

    /// <summary>
    /// Each game's title, description and card (web/know-ball/public/social, drawn by scripts/render-social-card.mjs).
    /// Every address under a game, any league or archive puzzle, shares its game's card.
    /// </summary>
    public static readonly IReadOnlyDictionary<string, SharePreview> Previews = new Dictionary<string, SharePreview>(StringComparer.OrdinalIgnoreCase)
    {
        ["letter-jacket"] = new("Letter Jacket — Know Ball", "Six guesses to find the daily sports word of 4, 5 or 6 letters. A new word every day, and practice as often as you like.", "letter-jacket"),
        ["scouting-report"] = new("Scouting Report — Know Ball", "Guess the player in 8 tries with team, position, height, age and number clues. A new NBA, NFL, MLB and NHL puzzle every day.", "scouting-report"),
        ["career-path"] = new("Career Path — Know Ball", "Every team they played for, in order. Who is it? A new NBA, NFL, MLB and NHL puzzle every day.", "career-path"),
        ["back-of-the-card"] = new("Back of the Card — Know Ball", "Every season's stats from a player's card, name blacked out. Who is it? A new puzzle every day.", "back-of-the-card"),
        ["team-photo"] = new("Team Photo — Know Ball", "A blank photo of a champion. Name the starters before your fourth miss. A new puzzle every day.", "team-photo"),
        ["pass-it-on"] = new("Pass It On — Know Ball", "Get from one player to another by naming teammates, one link at a time. A new NBA, NFL, MLB and NHL puzzle every day.", "pass-it-on"),
        ["trophy-room"] = new("Trophy Room — Know Ball", "One season's trophy shelf. Name every award winner before your fourth miss. A new puzzle every day.", "trophy-room"),
        ["wrong-locker"] = new("Wrong Locker — Know Ball", "Four players, one locker room, and one who does not belong. Find him in five rooms before your third miss. A new NBA, NFL, MLB and NHL puzzle every day.", "wrong-locker"),
        ["draft-class"] = new("Draft Class — Know Ball", "Five players from one draft class. Put them back in the order they were picked, in three tries. A new NBA, NFL, MLB and NHL puzzle every day.", "draft-class"),
        ["born-and-raised"] = new("Born and Raised — Know Ball", "Five players, one map. Tap the state or province each one was born in. A new NBA, NFL, MLB and NHL puzzle every day.", "born-and-raised"),
        ["who-had-more"] = new("Who Had More — Know Ball", "Two players, one stat. Tap the one who had more, ten times in a row if you can. A new NBA, NFL, MLB and NHL puzzle every day.", "who-had-more"),
        ["home-field"] = new("Home Field — Know Ball", "Five arenas, stadiums and ballparks. Drop a pin where each one stands. A new NBA, NFL, MLB and NHL puzzle every day.", "home-field"),
        ["both-benches"] = new("Both Benches — Know Ball", "Three teams across, three down. Fill each square with a player who played for both, and see how rare your picks were. A new NBA, NFL, MLB and NHL grid every day.", "both-benches"),
        ["numbers-dont-lie"] = new("Numbers Don't Lie — Know Ball", "Five questions about sports records, nicknames, famous numbers and history. A new quiz every day.", "numbers-dont-lie"),
    };

    private static string FirstSegment(PathString path) => (path.Value ?? "").TrimStart('/').Split('/', 2)[0];

    /// <summary>The shell with a game's own title, description, address and card in place of the site's.</summary>
    public static string WithPreview(string shell, string segment, string path)
    {
        if (!Previews.TryGetValue(segment, out var preview)) return shell;
        var title = WebUtility.HtmlEncode(preview.Title);
        var description = WebUtility.HtmlEncode(preview.Description);
        var image = $"{Origin}/social/{preview.Image}.png";
        var html = TitleTag().Replace(shell, $"<title>{title}</title>", 1);
        // The page description stays the site's: the app reads it as the home page's and sets each page's own.
        html = SetMeta(html, "property", "og:title", title);
        html = SetMeta(html, "property", "og:description", description);
        html = SetMeta(html, "property", "og:url", WebUtility.HtmlEncode(Origin + path));
        html = SetMeta(html, "property", "og:image", image);
        html = SetMeta(html, "property", "og:image:alt", $"{title}. {description}");
        return html;
    }

    private static string SetMeta(string html, string attribute, string name, string content) =>
        Regex.Replace(html, $@"(<meta {attribute}=""{Regex.Escape(name)}"" content="")[^""]*("")", m => m.Groups[1].Value + content + m.Groups[2].Value);

    [GeneratedRegex("<title>[^<]*</title>")]
    private static partial Regex TitleTag();

    public static bool IsPage(PathString path)
    {
        return PageSegments.Contains(FirstSegment(path));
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

    /// <summary>
    /// Sends index.html for a page address: 200 for a page the app has, 404 for anything else. A game's address gets
    /// its own link preview; each version is made once per build of the shell.
    /// </summary>
    public static IEndpointConventionBuilder MapSiteShell(this IEndpointRouteBuilder endpoints, string pattern)
    {
        var shells = new ConcurrentDictionary<(string Segment, DateTimeOffset Built), string>();
        return endpoints.MapFallback(pattern, async context =>
        {
            var env = context.RequestServices.GetRequiredService<IWebHostEnvironment>();
            var file = env.WebRootFileProvider.GetFileInfo("index.html");
            var segment = FirstSegment(context.Request.Path);
            context.Response.StatusCode = PageSegments.Contains(segment) ? StatusCodes.Status200OK : StatusCodes.Status404NotFound;
            context.Response.ContentType = "text/html; charset=utf-8";
            // The shell names the current scripts, so a browser checks for a new one each visit.
            context.Response.Headers.CacheControl = "no-cache";
            if (!Previews.ContainsKey(segment))
            {
                await context.Response.SendFileAsync(file);
                return;
            }
            var key = (segment.ToLowerInvariant(), file.LastModified);
            var html = shells.GetOrAdd(key, _ =>
            {
                using var reader = new StreamReader(file.CreateReadStream());
                return WithPreview(reader.ReadToEnd(), key.Item1, "/" + key.Item1);
            });
            await context.Response.WriteAsync(html);
        });
    }
}
