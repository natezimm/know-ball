using System.Net.Http.Headers;
using Microsoft.AspNetCore.Hosting;

namespace KnowBall.IntegrationTests;

/// <summary>
/// How the API serves the built Angular app: scripts and styles go out compressed, and the files the
/// build names by their content are kept by browsers for good, while the app shell is not.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class StaticSiteTests(ApiFactory factory) : IDisposable
{
    private readonly string _webRoot = Directory.CreateTempSubdirectory("know-ball-site-").FullName;

    private HttpClient Site()
    {
        File.WriteAllText(Path.Combine(_webRoot, "index.html"), "<!doctype html><app-root></app-root>" + new string(' ', 2000));
        File.WriteAllText(Path.Combine(_webRoot, "main-5F6GC5JD.js"), string.Concat(Enumerable.Repeat("console.log('know ball');", 200)));
        return factory.WithWebHostBuilder(builder => builder.UseWebRoot(_webRoot)).CreateClient();
    }

    private static HttpRequestMessage Get(string path)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, path);
        request.Headers.AcceptEncoding.Add(new StringWithQualityHeaderValue("gzip"));
        request.Headers.AcceptEncoding.Add(new StringWithQualityHeaderValue("br"));
        return request;
    }

    [Fact]
    public async Task Hashed_scripts_are_compressed_and_kept_for_a_year()
    {
        var response = await Site().SendAsync(Get("/main-5F6GC5JD.js"));

        response.EnsureSuccessStatusCode();
        Assert.Equal("gzip", Assert.Single(response.Content.Headers.ContentEncoding));
        Assert.Equal("public, max-age=31536000, immutable", response.Headers.CacheControl?.ToString());
    }

    [Fact]
    public async Task The_app_shell_is_compressed_and_checked_each_visit()
    {
        var response = await Site().SendAsync(Get("/scouting-report/nfl"));

        response.EnsureSuccessStatusCode();
        Assert.Single(response.Content.Headers.ContentEncoding);
        Assert.Equal("no-cache", response.Headers.CacheControl?.ToString());
    }

    [Fact]
    public async Task An_address_that_is_no_page_gets_the_shell_with_a_404()
    {
        var response = await Site().GetAsync("/no-such-page");

        Assert.Equal(System.Net.HttpStatusCode.NotFound, response.StatusCode);
        Assert.Contains("<app-root>", await response.Content.ReadAsStringAsync());
        Assert.Equal(System.Net.HttpStatusCode.OK, (await Site().GetAsync("/")).StatusCode);
    }

    [Fact]
    public async Task Every_response_carries_the_browser_safety_headers()
    {
        foreach (var path in new[] { "/", "/api/stats/summary" })
        {
            var response = await Site().GetAsync(path);
            Assert.Equal("nosniff", response.Headers.GetValues("X-Content-Type-Options").Single());
            Assert.Equal("DENY", response.Headers.GetValues("X-Frame-Options").Single());
            Assert.Contains("frame-ancestors 'none'", response.Headers.GetValues("Content-Security-Policy").Single());
            Assert.True(response.Headers.Contains("Referrer-Policy"));
            Assert.True(response.Headers.Contains("Permissions-Policy"));
            // The test server speaks plain http, so the site must not pin it to HTTPS.
            Assert.False(response.Headers.Contains("Strict-Transport-Security"));
        }
    }

    [Theory]
    [InlineData("/both-benches/not-a-league")]
    [InlineData("/trophy-room/mlb/extra")]
    [InlineData("/letter-jacket/nfl")]
    [InlineData("/numbers-dont-lie/puzzle/12")]
    [InlineData("/stats/extra")]
    public async Task Unknown_paths_under_real_pages_are_not_soft_404s(string path)
    {
        var response = await Site().GetAsync(path);
        Assert.Equal(System.Net.HttpStatusCode.NotFound, response.StatusCode);
        var html = await response.Content.ReadAsStringAsync();
        Assert.Contains("<app-root>", html);
        Assert.DoesNotContain("rel=\"canonical\"", html);
    }

    [Theory]
    [InlineData("/stats")]
    [InlineData("/mockups/themes")]
    [InlineData("/letter-jacket/practice")]
    [InlineData("/both-benches/puzzle/123")]
    public async Task Unlisted_pages_are_noindex_even_without_javascript(string path)
    {
        var client = Site();
        File.WriteAllText(Path.Combine(_webRoot, "index.html"),
            "<!doctype html><head><title>Know Ball</title></head><body><app-root></app-root></body>");
        var html = await client.GetStringAsync(path);
        Assert.Contains("""<meta name="robots" content="noindex">""", html);
        Assert.DoesNotContain("rel=\"canonical\"", html);
    }

    [Fact]
    public async Task A_game_address_carries_its_own_link_preview()
    {
        var client = Site();
        File.WriteAllText(Path.Combine(_webRoot, "index.html"), """
            <!doctype html><title>Know Ball</title>
            <meta name="description" content="Site description">
            <meta property="og:title" content="Know Ball">
            <meta property="og:url" content="https://knowball.nathanzimmerman.com/">
            <meta property="og:image" content="https://knowball.nathanzimmerman.com/social-card.png">
            <app-root></app-root>
            """);

        var game = await client.GetStringAsync("/career-path/nfl");
        Assert.Contains("<title>Career Path — Know Ball</title>", game);
        Assert.Contains("""<meta property="og:image" content="https://knowball.nathanzimmerman.com/social/career-path.png">""", game);
        Assert.Contains("""<meta property="og:url" content="https://knowball.nathanzimmerman.com/career-path">""", game);
        Assert.Contains("Site description", game);

        var home = await client.GetStringAsync("/stats");
        Assert.Contains("social-card.png", home);
        Assert.Contains("Site description", home);
    }

    [Fact]
    public void Every_preview_has_its_card_and_every_game_a_preview()
    {
        var root = RepositoryRoot();
        foreach (var image in KnowBall.Api.Endpoints.SiteShell.Previews.Values.Select(p => p.Image))
            Assert.True(File.Exists(Path.Combine(root, "web", "know-ball", "public", "social", image + ".png")), image);
        var games = File.ReadAllText(Path.Combine(root, "web", "know-ball", "src", "app", "core", "games.ts"));
        foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(games, @"slug: '([^']+)'"))
            Assert.Contains(m.Groups[1].Value, KnowBall.Api.Endpoints.SiteShell.Previews.Keys);
    }

    [Fact]
    public void The_structured_data_lists_every_game_in_order()
    {
        var root = RepositoryRoot();
        var games = File.ReadAllText(Path.Combine(root, "web", "know-ball", "src", "app", "core", "games.ts"));
        var index = File.ReadAllText(Path.Combine(root, "web", "know-ball", "src", "index.html"));
        var json = System.Text.RegularExpressions.Regex.Match(index, @"<script type=""application/ld\+json"">(.*?)</script>").Groups[1].Value;
        using var data = System.Text.Json.JsonDocument.Parse(json);
        var list = data.RootElement.GetProperty("@graph").EnumerateArray().Single(n => n.GetProperty("@type").GetString() == "ItemList");
        var listed = list.GetProperty("itemListElement").EnumerateArray().Select(i => i.GetProperty("url").GetString()!.Split('/').Last()).ToList();
        var slugs = System.Text.RegularExpressions.Regex.Matches(games, @"slug: '([^']+)'").Select(m => m.Groups[1].Value).ToList();

        Assert.Equal(slugs, listed);
    }

    private static string RepositoryRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "KnowBall.sln"))) dir = dir.Parent;
        Assert.NotNull(dir);
        return dir.FullName;
    }

    [Fact]
    public void The_server_knows_every_page_the_app_routes_to()
    {
        var routes = File.ReadAllText(Path.Combine(RepositoryRoot(), "web", "know-ball", "src", "app", "app.routes.ts"));
        var segments = System.Text.RegularExpressions.Regex.Matches(routes, @"path: '([^'*]*)'")
            .Select(m => m.Groups[1].Value.Split('/')[0])
            .Distinct()
            .ToList();

        Assert.NotEmpty(segments);
        Assert.All(segments, segment => Assert.Contains(segment, KnowBall.Api.Endpoints.SiteShell.PageSegments));
    }

    [Fact]
    public async Task Api_responses_are_not_compressed()
    {
        var response = await Site().SendAsync(Get("/api/stats/summary"));

        response.EnsureSuccessStatusCode();
        Assert.Empty(response.Content.Headers.ContentEncoding);
    }

    public void Dispose() => Directory.Delete(_webRoot, recursive: true);
}
