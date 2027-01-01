using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using KnowBall.Application.Import;
using KnowBall.Application.Players;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

public class PlayerSearchServiceTests : IDisposable
{
    private readonly TestDb _db = new();

    public PlayerSearchServiceTests()
    {
        var teams = new[] { new SourceTeam("DEN", "Denver", "Nuggets", "DEN"), new SourceTeam("LAL", "Los Angeles", "Lakers", "LAL") };
        var players = new[]
        {
            new SourcePlayer("1", "Nikola", "Jokić", "DEN", Position: "C", Popularity: 97),
            new SourcePlayer("2", "LeBron", "James", "LAL", Popularity: 100),
            new SourcePlayer("3", "Bronny", "James", "LAL", Popularity: 40),
            new SourcePlayer("4", "Jamal", "Murray", "DEN", Popularity: 70),
            new SourcePlayer("5", "James", "Harden", null, Popularity: 85),
            new SourcePlayer("6", "Luka", "Dončić", "LAL", Popularity: 96),
        };
        using var ctx = _db.NewContext();
        new PlayerImportService(ctx, new FakeTimeProvider(), NullLogger<PlayerImportService>.Instance)
            .RunAsync(new Fake(new SourceSnapshot("nba", 2025, teams, players))).GetAwaiter().GetResult();
    }

    private async Task<IReadOnlyList<PlayerSearchResult>> Search(string q, int limit = 10)
    {
        await using var ctx = _db.NewContext();
        return await new PlayerSearchService(ctx).SearchAsync(q, "nba", limit);
    }

    [Fact]
    public async Task Accent_insensitive()
    {
        var r = await Search("jokic");
        var jokic = Assert.Single(r);
        Assert.Equal("Nikola Jokić", jokic.FullName);
        Assert.Equal("DEN", jokic.TeamAbbreviation);
        Assert.Equal("Denver Nuggets", jokic.TeamName);

        Assert.Single(await Search("DONČIĆ"));
    }

    [Fact]
    public async Task Matches_start_of_any_word_but_not_the_middle()
    {
        Assert.Single(await Search("murr"));
        Assert.Empty(await Search("urray"));
    }

    [Fact]
    public async Task Best_known_come_first_whichever_name_matches()
    {
        var names = (await Search("jam")).Select(r => r.FullName).ToList();
        Assert.Equal(new[] { "LeBron James", "James Harden", "Jamal Murray", "Bronny James" }, names);
    }

    [Fact]
    public async Task A_whole_name_comes_before_a_longer_one_that_starts_the_same()
    {
        await using (var ctx = _db.NewContext())
        {
            var league = ctx.Leagues.Single(l => l.Code == "nba");
            ctx.Players.Add(new Player { League = league, ExternalId = "7", FullName = "Jo Jamison", NormalizedName = "jo jamison", IsActive = true, Popularity = 99 });
            ctx.Players.Add(new Player { League = league, ExternalId = "8", FullName = "Eddie Jam", NormalizedName = "eddie jam", IsActive = true, Popularity = 5 });
            await ctx.SaveChangesAsync();
        }
        Assert.Equal(["Eddie Jam", "LeBron James", "Jo Jamison"], (await Search("jam", limit: 3)).Select(r => r.FullName));
    }

    [Fact]
    public async Task A_whole_first_name_does_not_bury_a_better_known_player()
    {
        await using (var ctx = _db.NewContext())
        {
            var league = ctx.Leagues.Single(l => l.Code == "nba");
            ctx.Players.Add(new Player { League = league, ExternalId = "7", FullName = "Will Bench", NormalizedName = "will bench", IsActive = true, Popularity = 5 });
            ctx.Players.Add(new Player { League = league, ExternalId = "8", FullName = "Willie Star", NormalizedName = "willie star", IsActive = true, Popularity = 90 });
            ctx.Players.Add(new Player { League = league, ExternalId = "9", FullName = "Ken Will Jr.", NormalizedName = "ken will jr", IsActive = true, Popularity = 1 });
            await ctx.SaveChangesAsync();
        }
        Assert.Equal(["Ken Will Jr.", "Willie Star", "Will Bench"], (await Search("will")).Select(r => r.FullName));
    }

    /// <summary>An NBA or NHL season ends the year after it starts; an NFL or MLB one is filed under its only year.</summary>
    [Theory]
    [InlineData("nba", 1996, 2015, false, "1996–2016")]
    [InlineData("nhl", 1979, 1998, false, "1979–1999")]
    [InlineData("mlb", 1995, 2014, false, "1995–2014")]
    [InlineData("nfl", 2005, 2012, false, "2005–2012")]
    [InlineData("nfl", 2015, 2015, false, "2015")]
    [InlineData("nba", 2015, 2015, false, "2015–2016")]
    [InlineData("mlb", 2018, 2026, true, "2018–now")]
    [InlineData("mlb", null, 2014, false, null)]
    public void Career_years_follow_the_league(string league, int? from, int? to, bool active, string? expected) =>
        Assert.Equal(expected, PlayerSearchService.CareerYears(from, to, active, league));

    [Fact]
    public async Task Free_agent_has_no_team()
    {
        var harden = Assert.Single(await Search("harden"));
        Assert.Null(harden.TeamAbbreviation);
    }

    [Theory]
    [InlineData("")]
    [InlineData("j")]
    [InlineData("  ")]
    public async Task Too_short_returns_nothing(string q) => Assert.Empty(await Search(q));

    [Fact]
    public async Task Respects_limit() => Assert.Equal(2, (await Search("jam", limit: 2)).Count);

    public void Dispose() => _db.Dispose();

    private sealed class Fake(SourceSnapshot s) : IPlayerSource
    {
        public string Name => "fake";
        public Task<SourceSnapshot> FetchAsync(CancellationToken cancellationToken) => Task.FromResult(s);
    }
}
