using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using KnowBall.Application.Games;
using KnowBall.Application.Games.PassItOn;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

public class PassItOnGameTests : IDisposable
{
    private const string Me = "player-one-1234";
    private const string Slug = PassItOnGame.GameSlug;

    private readonly TestDb _db = new();
    private readonly FakeTimeProvider _clock = new(GameWorld.Start);
    private readonly Dictionary<string, int> _ids = [];
    // Kept for the whole test, as the site keeps it for the life of the process, so every test also checks that a
    // kept graph sees the data each test adds.
    private readonly LeagueCache _leagues = new();

    // Old Star (1990s) and New Star (2010s) are the only famous players with three seasons, so every daily joins them.
    // The shortest chain between them is four links: Link One, Link Two, Link Three. Side Guy leads off to a team of
    // fillers that never reaches New Star.
    public PassItOnGameTests()
    {
        using var ctx = _db.NewContext();
        var nba = new League { Code = "nba", Name = "NBA", Sport = "Basketball" };
        Team Team(string abbr, string city, string name) => new() { League = nba, ExternalId = abbr, Abbreviation = abbr, City = city, Name = name, LogoUrl = abbr == "BBB" ? null : $"https://logos/{abbr}.svg" };
        var teams = new Dictionary<string, Team>
        {
            ["AAA"] = Team("AAA", "Alpha", "Aces"), ["BBB"] = Team("BBB", "Beta", "Bears"), ["CCC"] = Team("CCC", "Gamma", "Cats"),
            ["DDD"] = Team("DDD", "Delta", "Dogs"), ["EEE"] = Team("EEE", "Echo", "Eagles"),
        };
        ctx.Teams.AddRange(teams.Values);

        void Add(string name, double popularity, params (string Team, int Season)[] seasons)
        {
            var space = name.IndexOf(' ');
            var player = new Player
            {
                League = nba, ExternalId = name.ToLowerInvariant().Replace(' ', '-'), FirstName = name[..space], LastName = name[(space + 1)..],
                FullName = name, NormalizedName = name.ToLowerInvariant(), Popularity = popularity, HeadshotUrl = $"https://heads/{name.Replace(' ', '-')}.png",
            };
            foreach (var (team, season) in seasons) player.SeasonStats.Add(new PlayerSeasonStat { Season = season, Team = teams[team], Games = 60 });
            ctx.Add(player);
        }

        Add("Old Star", 90, ("AAA", 1990), ("AAA", 1991), ("AAA", 1992), ("AAA", 1993), ("AAA", 1994));
        Add("Link One", 40, ("AAA", 1994), ("BBB", 1998));
        Add("Link Two", 30, ("BBB", 1998), ("CCC", 2005));
        Add("Link Three", 20, ("CCC", 2005), ("DDD", 2012));
        Add("New Star", 95, ("DDD", 2010), ("DDD", 2011), ("DDD", 2012), ("DDD", 2013));
        Add("Side Guy", 10, ("AAA", 1993), ("EEE", 2000));
        for (var i = 1; i <= 6; i++) Add($"Filler {i}", 5, ("EEE", 2000));
        Add("Nobody Else", 5, ("EEE", 1980));
        ctx.SaveChanges();
        foreach (var p in ctx.Players) _ids[p.FullName] = p.Id;
    }

    public void Dispose()
    {
        _db.Dispose();
        GC.SuppressFinalize(this);
    }

    private (GameService Service, Infrastructure.Persistence.TriviaDbContext Ctx) Engine(int seed = 1)
    {
        var ctx = _db.NewContext();
        var calendar = new PuzzleCalendar(_clock);
        var registry = new GameRegistry([new PassItOnGame(ctx, _leagues)]);
        var scheduler = new PuzzleScheduler(ctx, calendar, _clock, NullLogger<PuzzleScheduler>.Instance) { Random = new Random(seed) };
        return (new GameService(ctx, registry, scheduler, calendar, _clock), ctx);
    }

    /// <summary>Today's puzzle; with <paramref name="start"/>, remade until it starts from that player.</summary>
    private async Task<GameState> Daily(string? start = null)
    {
        for (var seed = 1; seed < 50; seed++)
        {
            var (service, ctx) = Engine(seed);
            using (ctx)
            {
                var outcome = await service.GetDailyAsync(Slug, Me, default);
                Assert.True(outcome.Ok, outcome.Error);
                if (start is null || StartName(outcome.Result!) == start) return outcome.Result!;
            }
            await using var db = _db.NewContext();
            db.Puzzles.RemoveRange(db.Puzzles);
            await db.SaveChangesAsync();
        }
        throw new InvalidOperationException($"No daily started from {start}.");
    }

    private async Task<GameOutcome<GameState>> Guess(int puzzleId, string name)
    {
        var (service, ctx) = Engine();
        using (ctx) return await service.GuessAsync(Slug, puzzleId, _ids[name], Me, default);
    }

    private static string StartName(GameState state) => state.Payload["start"]!["name"]!.GetValue<string>();

    /// <summary>The names that link the two ends, in the order this daily runs, ending with the end player.</summary>
    private static List<string> Chain(GameState state)
    {
        List<string> forward = ["Link One", "Link Two", "Link Three", "New Star"];
        return StartName(state) == "Old Star" ? forward : ["Link Three", "Link Two", "Link One", "Old Star"];
    }

    [Fact]
    public void The_graph_finds_the_fewest_links_and_the_latest_season_two_players_shared()
    {
        var graph = new TeammateGraph([
            new Spell(1, 10, 2000), new Spell(2, 10, 2000), new Spell(2, 10, 2004), new Spell(1, 10, 2004),
            new Spell(2, 20, 2005), new Spell(3, 20, 2005), new Spell(4, 20, 2005), new Spell(3, 30, 2008), new Spell(5, 30, 2008),
            new Spell(4, 40, 2008), new Spell(5, 40, 2008), new Spell(9, 90, 1970),
        ]);

        Assert.Equal((10, 2004), graph.Shared(1, 2));
        Assert.Null(graph.Shared(1, 3));
        Assert.Equal(new Dictionary<int, int> { [1] = 0, [2] = 1, [3] = 2, [4] = 2, [5] = 3 }, graph.Distances(1));
        Assert.Empty(graph.Distances(42));
        // Two chains of three links; the higher-ranked middle player wins.
        Assert.Equal([1, 2, 4, 5], graph.Path(1, 5, id => id == 4 ? 10 : 1));
        Assert.Equal([1, 2, 3, 5], graph.Path(1, 5, _ => 0));
        Assert.Null(graph.Path(1, 9, _ => 0));
        Assert.Equal((4, (20, 2005)), graph.CloserVia(2, graph.Distances(5), _ => 0, new HashSet<int> { 3 }));
    }

    [Fact]
    public void The_chain_prefers_well_known_middles_over_one_famous_step_and_an_obscure_rest()
    {
        // 1 to 6 in three links: through 2 (famous) then 3 (obscure), or through 4 then 5 (both fairly known).
        var graph = new TeammateGraph([
            new Spell(1, 10, 2000), new Spell(2, 10, 2000), new Spell(4, 10, 2000),
            new Spell(2, 20, 2003), new Spell(3, 20, 2003), new Spell(4, 30, 2004), new Spell(5, 30, 2004),
            new Spell(3, 40, 2008), new Spell(5, 40, 2008), new Spell(6, 40, 2008),
        ]);
        var fame = new Dictionary<int, double> { [2] = 90, [3] = 1, [4] = 40, [5] = 30 };

        Assert.Equal([1, 4, 5, 6], graph.Path(1, 6, id => fame.GetValueOrDefault(id)));
        // The greedy step-by-step pick would have gone the other way.
        Assert.Equal(2, graph.Closer(1, graph.Distances(6), id => fame.GetValueOrDefault(id), new HashSet<int>()));
        // A weak player every chain shares sets the floor; the best total then decides (2, 90, 3 over 2, 40, 30).
        var shared = new TeammateGraph([
            new Spell(1, 1, 2000), new Spell(2, 1, 2000),
            new Spell(2, 2, 2001), new Spell(3, 2, 2001), new Spell(4, 3, 2002), new Spell(2, 3, 2002),
            new Spell(3, 4, 2003), new Spell(5, 4, 2003), new Spell(4, 5, 2004), new Spell(6, 5, 2004),
            new Spell(5, 6, 2005), new Spell(6, 6, 2005), new Spell(9, 6, 2005),
        ]);
        var ranks = new Dictionary<int, double> { [2] = 1, [3] = 90, [4] = 40, [5] = 2, [6] = 30 };
        Assert.Equal([1, 2, 3, 5, 9], shared.Path(1, 9, id => ranks.GetValueOrDefault(id)));
        Assert.Equal([1, 6], new TeammateGraph([new Spell(1, 1, 1), new Spell(6, 1, 1)]).Path(1, 6, _ => 0));
    }

    [Theory]
    [InlineData("Karl-Anthony Towns", "K. T.")]
    [InlineData("Ken Griffey Jr.", "K. G.")]
    [InlineData("Shaquille O'Neal", "S. O.")]
    [InlineData("Ron Hextall III", "R. H.")]
    public void Initials_leave_out_suffixes(string name, string initials) =>
        Assert.Equal(initials, PassItOnGame.Initials(name));

    [Fact]
    public async Task The_daily_shows_both_ends_and_their_teams_but_not_the_chain()
    {
        var state = await Daily();

        Assert.Equal((3, GameStatus.Playing), (state.MaxGuesses, state.Status));
        Assert.Contains(StartName(state), new[] { "Old Star", "New Star" });
        Assert.Equal(PassItOnGame.MaxLinks, state.Payload["maxLinks"]!.GetValue<int>());
        var old = StartName(state) == "Old Star" ? state.Payload["start"]! : state.Payload["end"]!;
        Assert.Equal((1990, 1994), (old["from"]!.GetValue<int>(), old["to"]!.GetValue<int>()));
        Assert.Equal("AAA", old["teams"]![0]!["abbreviation"]!.GetValue<string>());
        Assert.Equal("https://logos/AAA.svg", old["teams"]![0]!["logoUrl"]!.GetValue<string>());

        var json = state.Payload.ToJsonString();
        Assert.DoesNotContain("Link ", json);
        Assert.DoesNotContain("\"par\"", json);
        Assert.Null(state.Answer);

        await using var db = _db.NewContext();
        var puzzle = await db.Puzzles.SingleAsync();
        Assert.Equal(GameType.PassItOn, puzzle.GameType);
        Assert.Contains("\"par\":4", puzzle.SecretJson);
    }

    [Fact]
    public async Task A_kept_graph_is_built_once_and_again_only_when_the_stamp_changes()
    {
        var cache = new LeagueCache();
        var builds = 0;
        Task<LeagueTeammates> Get(string name, int league, string stamp) => cache.GetAsync(name, league, stamp, _ =>
        {
            builds++;
            return Task.FromResult(new LeagueTeammates(new TeammateGraph([]), new Dictionary<int, double>()));
        }, CancellationToken.None);

        var first = await Get(Slug, 1, "a");
        Assert.Same(first, await Get(Slug, 1, "a"));
        // Another league and another game's data are kept apart.
        await Get(Slug, 2, "a");
        await Get("other", 1, "a");
        var changed = await Get(Slug, 1, "b");

        Assert.Equal(4, builds);
        Assert.NotSame(first, changed);
    }

    [Fact]
    public async Task A_build_holds_up_only_its_own_game_and_outlives_the_visitor_who_started_it()
    {
        var cache = new LeagueCache();
        var started = new TaskCompletionSource();
        var finish = new TaskCompletionSource();
        using var visitor = new CancellationTokenSource();
        var slow = cache.GetAsync("slow", 1, "a", async ct =>
        {
            started.SetResult();
            await finish.Task.WaitAsync(ct);
            return "built";
        }, visitor.Token);
        await started.Task;

        Assert.Equal("other", await cache.GetAsync("other", 1, "a", _ => Task.FromResult("other"), CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(5)));

        await visitor.CancelAsync();
        finish.SetResult();
        Assert.Equal("built", await slow);
        Assert.Equal("built", await cache.GetAsync("slow", 1, "a", _ => Task.FromResult("again"), CancellationToken.None));
    }

    [Fact]
    public async Task A_kept_graph_picks_up_a_season_imported_after_it_was_built()
    {
        // Making the daily builds and keeps the graph, in which "Nobody Else" shares no team-season with either end.
        var state = await Daily();

        await using (var db = _db.NewContext())
        {
            var start = await db.Players.Include(p => p.SeasonStats).SingleAsync(p => p.FullName == StartName(state));
            var spell = start.SeasonStats.OrderBy(s => s.Season).First();
            db.PlayerSeasonStats.Add(new PlayerSeasonStat { PlayerId = _ids["Nobody Else"], TeamId = spell.TeamId, Season = spell.Season, Games = 10 });
            await db.SaveChangesAsync();
        }

        var linked = (await Guess(state.PuzzleId, "Nobody Else")).Result!.Guesses[^1];
        Assert.Equal(1, linked.Feedback!["link"]!.GetValue<int>());
    }

    [Fact]
    public async Task A_graph_built_during_an_import_is_rebuilt_when_the_import_finishes()
    {
        int runId;
        await using (var db = _db.NewContext())
        {
            var run = new ImportRun { Source = "history", LeagueCode = "nba", StartedAt = GameWorld.Start, Status = ImportStatus.Running };
            db.ImportRuns.Add(run);
            await db.SaveChangesAsync();
            runId = run.Id;
        }

        // The daily is made, and the graph kept, while the import is still going.
        var state = await Daily();

        await using (var db = _db.NewContext())
        {
            // The import then corrects a season line in place, which gives no table a new id, and finishes.
            var start = await db.Players.Include(p => p.SeasonStats).SingleAsync(p => p.FullName == StartName(state));
            var spell = start.SeasonStats.OrderBy(s => s.Season).First();
            var line = await db.PlayerSeasonStats.SingleAsync(s => s.PlayerId == _ids["Nobody Else"]);
            (line.TeamId, line.Season) = (spell.TeamId, spell.Season);
            var run = await db.ImportRuns.SingleAsync(r => r.Id == runId);
            (run.FinishedAt, run.Status) = (GameWorld.Start, ImportStatus.Succeeded);
            await db.SaveChangesAsync();
        }

        var linked = (await Guess(state.PuzzleId, "Nobody Else")).Result!.Guesses[^1];
        Assert.Equal(1, linked.Feedback!["link"]!.GetValue<int>());
    }

    [Fact]
    public async Task Teammates_extend_the_chain_for_free_and_the_end_player_wins()
    {
        var state = await Daily();
        var chain = Chain(state);

        var first = (await Guess(state.PuzzleId, chain[0])).Result!;
        var link = first.Guesses[^1];
        Assert.False(link.Correct);
        Assert.False(link.IsMiss);
        Assert.Equal(1, link.Feedback!["link"]!.GetValue<int>());
        Assert.Equal(StartName(state) == "Old Star" ? ("AAA", 1994) : ("DDD", 2012),
            (link.Feedback["via"]!["abbreviation"]!.GetValue<string>(), link.Feedback["via"]!["season"]!.GetValue<int>()));
        Assert.NotEmpty(link.Feedback["teams"]!.AsArray());
        Assert.StartsWith("https://logos/", link.Feedback["via"]!["logoUrl"]!.GetValue<string>());

        foreach (var name in chain.Skip(1).SkipLast(1))
            Assert.Equal(GameStatus.Playing, (await Guess(state.PuzzleId, name)).Result!.Status);
        var won = (await Guess(state.PuzzleId, chain[^1])).Result!;

        Assert.Equal(GameStatus.Won, won.Status);
        Assert.True(won.Guesses[^1].Correct);
        Assert.Equal(4, won.Answer!["par"]!.GetValue<int>());
        Assert.Equal(5, won.Answer["path"]!.AsArray().Count);
        Assert.Null(won.Answer["path"]![0]!["via"]);

        await using var db = _db.NewContext();
        var result = await db.UserResults.SingleAsync();
        Assert.Equal((true, 1, 0), (result.Solved, result.Score, result.HintsUsed)); // no misses: score 1
    }

    [Fact]
    public async Task A_name_that_does_not_link_is_a_miss_with_a_hint_and_three_lose()
    {
        var state = await Daily();
        var start = StartName(state);

        var miss = (await Guess(state.PuzzleId, "Nobody Else")).Result!;
        Assert.True(miss.Guesses[^1].IsMiss);
        Assert.True(miss.Guesses[^1].Feedback!["notTeammate"]!.GetValue<bool>());
        // The hint is the team the start player shared with the next player on the shortest chain.
        Assert.Equal(start == "Old Star" ? "AAA" : "DDD", miss.Guesses[^1].Feedback!["hint"]!["abbreviation"]!.GetValue<string>());

        Assert.Null(miss.Guesses[^1].Feedback!["initials"]);
        var again = (await Guess(state.PuzzleId, "Nobody Else")).Result!;
        Assert.False(again.Guesses[^1].IsMiss);
        Assert.True(again.Guesses[^1].Feedback!["again"]!.GetValue<bool>());

        var self = (await Guess(state.PuzzleId, start)).Result!;
        Assert.False(self.Guesses[^1].IsMiss);
        Assert.True(self.Guesses[^1].Feedback!["inChain"]!.GetValue<bool>());

        // The second miss points to the same teammate, now with their initials.
        var second = (await Guess(state.PuzzleId, "Filler 1")).Result!.Guesses[^1].Feedback!;
        Assert.Equal(start == "Old Star" ? "AAA" : "DDD", second["hint"]!["abbreviation"]!.GetValue<string>());
        Assert.Equal(start == "Old Star" ? "L. O." : "L. T.", second["initials"]!.GetValue<string>());
        var lost = (await Guess(state.PuzzleId, "Filler 2")).Result!;
        Assert.Equal(GameStatus.Lost, lost.Status);
        Assert.Equal(4, lost.Answer!["par"]!.GetValue<int>());
    }

    [Fact]
    public async Task A_name_that_missed_can_link_later_and_a_link_named_again_is_free()
    {
        var state = await Daily();
        var chain = Chain(state);

        Assert.True((await Guess(state.PuzzleId, chain[1])).Result!.Guesses[^1].IsMiss);
        await Guess(state.PuzzleId, chain[0]);
        var later = (await Guess(state.PuzzleId, chain[1])).Result!;
        Assert.Equal(2, later.Guesses[^1].Feedback!["link"]!.GetValue<int>());

        var twice = (await Guess(state.PuzzleId, chain[0])).Result!;
        Assert.False(twice.Guesses[^1].IsMiss);
        Assert.True(twice.Guesses[^1].Feedback!["inChain"]!.GetValue<bool>());
    }

    [Fact]
    public async Task A_free_repeat_of_a_miss_does_not_stop_the_name_linking_later()
    {
        var state = await Daily();
        var chain = Chain(state);

        await Guess(state.PuzzleId, chain[1]);
        Assert.True((await Guess(state.PuzzleId, chain[1])).Result!.Guesses[^1].Feedback!["again"]!.GetValue<bool>());
        await Guess(state.PuzzleId, chain[0]);
        var later = (await Guess(state.PuzzleId, chain[1])).Result!;
        Assert.Equal(2, later.Guesses[^1].Feedback!["link"]!.GetValue<int>());
    }

    [Fact]
    public async Task A_season_missed_in_the_middle_of_a_stint_links_no_one()
    {
        // Gap Year played for AAA in 1990 and 1994 only; one stint spans the years between, when Old Star's only
        // teammate in 1992 was someone else. Without a season line for 1992 the two never shared a season.
        await using (var ctx = _db.NewContext())
        {
            var aaa = await ctx.Teams.SingleAsync(t => t.Abbreviation == "AAA");
            var nba = await ctx.Leagues.SingleAsync();
            var gap = new Player { League = nba, ExternalId = "gap", FirstName = "Gap", LastName = "Year", FullName = "Gap Year", NormalizedName = "gap year" };
            gap.SeasonStats.Add(new PlayerSeasonStat { Season = 1985, Team = aaa });
            gap.SeasonStats.Add(new PlayerSeasonStat { Season = 1996, Team = aaa });
            gap.Stints.Add(new PlayerTeamStint { Team = aaa, StartSeason = 1985, EndSeason = 1996 });
            var lineman = new Player { League = nba, ExternalId = "line", FirstName = "Big", LastName = "Lineman", FullName = "Big Lineman", NormalizedName = "big lineman" };
            lineman.Stints.Add(new PlayerTeamStint { Team = aaa, StartSeason = 1991, EndSeason = 1992 });
            ctx.Players.AddRange(gap, lineman);
            await ctx.SaveChangesAsync();
            _ids["Gap Year"] = gap.Id;
            _ids["Big Lineman"] = lineman.Id;
        }
        var state = await Daily("Old Star");

        Assert.True((await Guess(state.PuzzleId, "Gap Year")).Result!.Guesses[^1].IsMiss);
        // Someone with no season lines at all is placed by the stint.
        Assert.Equal(1, (await Guess(state.PuzzleId, "Big Lineman")).Result!.Guesses[^1].Feedback!["link"]!.GetValue<int>());
    }

    [Fact]
    public async Task The_chain_runs_out_after_six_links()
    {
        var state = await Daily("Old Star"); // the dead end hangs off Old Star's team

        foreach (var name in new[] { "Side Guy", "Filler 1", "Filler 2", "Filler 3", "Filler 4" })
            Assert.Equal(GameStatus.Playing, (await Guess(state.PuzzleId, name)).Result!.Status);
        var lost = (await Guess(state.PuzzleId, "Filler 5")).Result!;

        Assert.Equal(GameStatus.Lost, lost.Status);
        Assert.Equal(6, lost.Guesses[^1].Feedback!["link"]!.GetValue<int>());
        Assert.DoesNotContain(lost.Guesses, g => g.IsMiss);
    }
}
