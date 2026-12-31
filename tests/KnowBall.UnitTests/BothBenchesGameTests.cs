using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using KnowBall.Application.Games;
using KnowBall.Application.Games.BothBenches;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

public class BothBenchesGameTests : IDisposable
{
    private const string Me = "player-one-1234";
    private const string You = "player-two-5678";
    private const string Slug = BothBenchesGame.GameSlug;
    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    private readonly TestDb _db = new();
    private readonly FakeTimeProvider _clock = new(GameWorld.Start);
    private readonly Dictionary<string, int> _players = [];
    private readonly Dictionary<string, int> _teams = [];

    // Seven current teams, A to G. For every pair, three players who played for both ("AB1", "AB2", "AB3"), so any grid of
    // six of them has three answers a square. "Old" is A's former name; "Gone" folded long ago and must never be on a grid.
    // "Solo" played only for A.
    public BothBenchesGameTests()
    {
        using var ctx = _db.NewContext();
        var nba = new League { Code = "nba", Name = "NBA", Sport = "Basketball" };
        ctx.Leagues.Add(nba);
        var teams = "ABCDEFG".ToDictionary(c => c.ToString(), c => new Team
        {
            League = nba, ExternalId = $"{c}", Abbreviation = $"{c}{c}{c}", City = $"City {c}", Name = $"Team {c}", LogoUrl = $"https://logos/{c}.svg",
        });
        teams["Old"] = new Team { League = nba, ExternalId = "OLD", Abbreviation = "OLD", City = "Old", Name = "Name", ActiveFrom = 1960, ActiveTo = 1980 };
        teams["Gone"] = new Team { League = nba, ExternalId = "GON", Abbreviation = "GON", City = "Gone", Name = "Folds", ActiveFrom = 1946, ActiveTo = 1950 };
        ctx.Teams.AddRange(teams.Values);
        ctx.SaveChanges();
        teams["Old"].FranchiseId = teams["A"].Id;
        ctx.SaveChanges();
        foreach (var (key, team) in teams) _teams[key] = team.Id;

        var popularity = 100;
        void Add(string name, params string[] playedFor)
        {
            var player = new Player
            {
                League = nba, ExternalId = name, FirstName = "P", LastName = name, FullName = name, NormalizedName = name.ToLowerInvariant(),
                Popularity = popularity--, HeadshotUrl = $"https://heads/{name}.png", UpdatedAt = GameWorld.Start,
            };
            var order = 0;
            foreach (var t in playedFor) player.Stints.Add(new PlayerTeamStint { Team = teams[t], StartSeason = 2000 + order, Seasons = 1, Order = order++ });
            ctx.Players.Add(player);
        }

        const string six = "ABCDEFG";
        for (var i = 0; i < six.Length; i++)
        for (var j = i + 1; j < six.Length; j++)
        for (var k = 1; k <= 3; k++)
            Add($"{six[i]}{six[j]}{k}", six[i].ToString(), six[j].ToString());
        // Played for A under its old name, and for B: still fits A × B.
        Add("OldB", "Old", "B");
        Add("GoneA", "Gone", "A");
        Add("Solo", "A");
        ctx.SaveChanges();
        foreach (var p in ctx.Players) _players[p.FullName] = p.Id;
    }

    public void Dispose()
    {
        _db.Dispose();
        GC.SuppressFinalize(this);
    }

    private (GameService Service, BothBenchesCrowd Crowd, Infrastructure.Persistence.TriviaDbContext Ctx) Engine(int seed = 1)
    {
        var ctx = _db.NewContext();
        var calendar = new PuzzleCalendar(_clock);
        var registry = new GameRegistry([new BothBenchesGame(ctx)]);
        var scheduler = new PuzzleScheduler(ctx, calendar, _clock, NullLogger<PuzzleScheduler>.Instance) { Random = new Random(seed) };
        return (new GameService(ctx, registry, scheduler, calendar, _clock), new BothBenchesCrowd(ctx), ctx);
    }

    private static BenchPayload Payload(GameState state) => state.Payload.Deserialize<BenchPayload>(Web)!;

    /// <summary>The letter of each team in a square, "A" to "F".</summary>
    private (string Row, string Column) Teams(GameState state, int square)
    {
        var payload = Payload(state);
        string Letter(BenchTeam team) => _teams.Single(t => t.Value == team.TeamId).Key;
        return (Letter(payload.Rows[square / 3]), Letter(payload.Columns[square % 3]));
    }

    /// <summary>The k-th player (1 to 3) who played for both teams of a square.</summary>
    private int Fits(GameState state, int square, int k = 1)
    {
        var (row, column) = Teams(state, square);
        var pair = string.CompareOrdinal(row, column) < 0 ? row + column : column + row;
        return _players[$"{pair}{k}"];
    }

    /// <summary>A player who played for neither team of a square.</summary>
    private int Neither(GameState state, int square)
    {
        var (row, column) = Teams(state, square);
        var others = "ABCDEFG".Where(c => c.ToString() != row && c.ToString() != column).Take(2).ToArray();
        // The third of each pair, as the tests fill squares with the first and second.
        return _players[$"{others[0]}{others[1]}3"];
    }

    private async Task<GameState> Guess(GameService service, GameState state, int square, int playerId, string who = Me, Guid? requestId = null)
    {
        var outcome = await service.GuessSquareAsync(Slug, state.PuzzleId, square, playerId, who, CancellationToken.None, requestId);
        Assert.True(outcome.Ok, outcome.Error);
        return outcome.Result!;
    }

    [Fact]
    public async Task Daily_grid_has_six_current_teams_and_no_answers()
    {
        var (service, _, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        var payload = Payload(state);

        Assert.Equal(3, payload.Rows.Count);
        Assert.Equal(3, payload.Columns.Count);
        var ids = payload.Rows.Concat(payload.Columns).Select(t => t.TeamId).ToList();
        Assert.Equal(6, ids.Distinct().Count());
        Assert.DoesNotContain(_teams["Gone"], ids);
        Assert.DoesNotContain(_teams["Old"], ids);
        Assert.All(payload.Rows.Concat(payload.Columns), t => Assert.StartsWith("City ", t.Name));
        Assert.Equal(BothBenchesGame.MaxMisses, payload.MaxMisses);
        Assert.Equal(9, state.MaxGuesses);
        Assert.Null(state.Answer);
        Assert.DoesNotContain("AB1", state.Payload.ToJsonString());
    }

    [Fact]
    public async Task Right_names_are_free_and_the_third_miss_ends_the_grid()
    {
        var (service, _, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;

        state = await Guess(service, state, 0, Fits(state, 0));
        state = await Guess(service, state, 4, Fits(state, 4));
        Assert.True(state.Guesses.All(g => g.Correct));
        Assert.Equal("0", state.Guesses[0].Place);

        state = await Guess(service, state, 1, Neither(state, 1));
        var miss = state.Guesses[^1];
        Assert.False(miss.Correct);
        Assert.False((bool)miss.Feedback!["row"]!);
        Assert.False((bool)miss.Feedback!["column"]!);
        state = await Guess(service, state, 2, Neither(state, 2));
        Assert.Equal(GameStatus.Playing, state.Status);
        state = await Guess(service, state, 3, Neither(state, 3));

        Assert.Equal(GameStatus.Lost, state.Status);
        var squares = state.Answer!["squares"]!.AsArray();
        Assert.Equal(9, squares.Count);
        Assert.All(squares, s => Assert.True((int)s!["count"]! >= 3));
        Assert.Contains(squares[0]!["best"]!.AsArray(), p => (int)p!["playerId"]! == Fits(state, 0));
    }

    [Fact]
    public async Task A_miss_says_which_of_the_two_teams_the_player_had()
    {
        var (service, _, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        // Solo played only for A: put him in a square with A on one side, if there is one, else anywhere.
        var square = Enumerable.Range(0, 9).FirstOrDefault(i => Teams(state, i).Row == "A" || Teams(state, i).Column == "A");
        state = await Guess(service, state, square, _players["Solo"]);

        var feedback = state.Guesses[0].Feedback!;
        var (r, c) = Teams(state, square);
        Assert.Equal(r == "A", (bool)feedback["row"]!);
        Assert.Equal(c == "A", (bool)feedback["column"]!);
    }

    [Fact]
    public async Task A_former_name_counts_for_the_franchise()
    {
        // Seeds until a grid puts A and B in one square.
        for (var seed = 1; seed < 60; seed++)
        {
            var (service, _, ctx) = Engine(seed);
            var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
            var square = Enumerable.Range(0, 9).Where(i => Teams(state, i) is ("A", "B") or ("B", "A")).Cast<int?>().FirstOrDefault();
            if (square is null)
            {
                await ctx.Puzzles.ExecuteDeleteAsync();
                continue;
            }
            state = await Guess(service, state, square.Value, _players["OldB"]);
            Assert.True(state.Guesses[0].Correct);
            return;
        }
        Assert.Fail("No grid put A and B together.");
    }

    [Fact]
    public async Task A_player_fills_one_square_and_a_filled_square_takes_no_more()
    {
        var (service, _, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        var first = Fits(state, 0);
        state = await Guess(service, state, 0, first);

        var again = await service.GuessSquareAsync(Slug, state.PuzzleId, 0, Fits(state, 0, 2), Me, CancellationToken.None);
        Assert.Equal(GameFailure.Invalid, again.Failure);
        Assert.Equal("That square is filled.", again.Error);

        var twice = await service.GuessSquareAsync(Slug, state.PuzzleId, 1, first, Me, CancellationToken.None);
        Assert.Equal(GameFailure.Invalid, twice.Failure);
        Assert.Contains("already fills a square", twice.Error);

        state = await Guess(service, state, 1, Neither(state, 1));
        var repeat = await service.GuessSquareAsync(Slug, state.PuzzleId, 1, Neither(state, 1), Me, CancellationToken.None);
        Assert.Equal(GameFailure.Invalid, repeat.Failure);
        Assert.Contains("already tried", repeat.Error);

        var off = await service.GuessSquareAsync(Slug, state.PuzzleId, 9, first, Me, CancellationToken.None);
        Assert.Equal(GameFailure.Invalid, off.Failure);
        var plain = await service.GuessAsync(Slug, state.PuzzleId, first, Me, CancellationToken.None);
        Assert.Equal(GameFailure.Invalid, plain.Failure);
    }

    [Fact]
    public async Task A_full_grid_wins_with_nine_points()
    {
        var (service, _, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        for (var i = 0; i < 9; i++)
        {
            // The same pair can sit in two squares only if a team is repeated, which a grid never does; still, pick a fresh name.
            var used = state.Guesses.Select(g => g.PlayerId).ToHashSet();
            var name = Enumerable.Range(1, 3).Select(k => Fits(state, i, k)).First(id => !used.Contains(id));
            state = await Guess(service, state, i, name);
        }

        Assert.Equal(GameStatus.Won, state.Status);
        var stats = (await service.GetStatsAsync(Me, CancellationToken.None)).Single();
        Assert.Equal(1, stats.Wins);
        Assert.Equal(1, stats.Distribution[8]);
        Assert.Equal(9, stats.TotalPoints);
        var today = (await service.GetTodayAsync(Me, CancellationToken.None)).Single();
        Assert.Equal(9, today.Guesses);
    }

    [Theory]
    [InlineData(6, GameStatus.Won)]
    [InlineData(5, GameStatus.Lost)]
    public async Task Stopping_early_keeps_the_squares_filled(int filled, string status)
    {
        var (service, _, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        for (var i = 0; i < filled; i++) state = await Guess(service, state, i, Fits(state, i));

        var stopped = await service.GiveUpAsync(Slug, state.PuzzleId, Me, CancellationToken.None);
        Assert.True(stopped.Ok, stopped.Error);
        Assert.Equal(status, stopped.Result!.Status);
        Assert.True(stopped.Result.GaveUp);
        Assert.NotNull(stopped.Result.Answer);

        var archive = (await service.GetArchiveAsync(Slug, Me, CancellationToken.None)).Result!;
        Assert.Equal(filled, archive.Single().Guesses);
        var history = (await service.GetHistoryAsync(Me, CancellationToken.None)).Single();
        Assert.Equal(filled, history.Guesses);
        Assert.Equal(filled, (await service.GetStatsAsync(Me, CancellationToken.None)).Single().TotalPoints);
    }

    [Fact]
    public async Task A_retried_request_is_saved_once()
    {
        var (service, _, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        var request = Guid.NewGuid();
        await Guess(service, state, 0, Fits(state, 0), requestId: request);
        state = await Guess(service, state, 0, Fits(state, 0), requestId: request);
        Assert.Single(state.Guesses);

        var other = await service.GuessSquareAsync(Slug, state.PuzzleId, 1, Fits(state, 1), Me, CancellationToken.None, request);
        Assert.Equal(GameFailure.Conflict, other.Failure);
    }

    [Fact]
    public async Task The_crowd_shows_only_after_the_grid_and_scores_rare_picks_higher()
    {
        var (service, crowd, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;

        Assert.Equal(GameFailure.Conflict, (await crowd.GetAsync(state.PuzzleId, Me, CancellationToken.None)).Failure);

        // Both name the same player in square 0; in square 1 they differ. Then both stop.
        var mine = await Guess(service, state, 0, Fits(state, 0));
        mine = await Guess(service, mine, 1, Fits(state, 1, 1));
        var yours = await Guess(service, state, 0, Fits(state, 0), You);
        yours = await Guess(service, yours, 1, Fits(state, 1, 2), You);
        await service.GiveUpAsync(Slug, state.PuzzleId, Me, CancellationToken.None);

        // Only finished grids count: yours is still open.
        var alone = (await crowd.GetAsync(state.PuzzleId, Me, CancellationToken.None)).Result!;
        Assert.Equal((0, 0), (alone.Plays, alone.DeepCuts));
        Assert.Equal(0, alone.Squares[0].Percent);
        Assert.NotNull(alone.Squares[0].Mine);
        Assert.Empty(alone.Squares[0].Popular);

        await service.GiveUpAsync(Slug, state.PuzzleId, You, CancellationToken.None);
        var result = (await crowd.GetAsync(state.PuzzleId, Me, CancellationToken.None)).Result!;
        // Only the other grid is counted, never my own.
        Assert.Equal(1, result.Plays);
        Assert.Equal(100, result.Squares[0].Percent);
        Assert.Equal(1, result.Squares[0].Filled);
        Assert.Equal(1, result.Squares[0].Popular.Single().Count);
        Assert.Equal(0, result.Squares[1].Percent);
        Assert.NotEqual(result.Squares[1].Mine!.PlayerId, result.Squares[1].Popular.Single().PlayerId);
        Assert.Null(result.Squares[2].Mine);
        // Square 0 was the obvious pick (0) and nobody else had square 1 (100).
        Assert.Equal(100, result.DeepCuts);
    }

    [Fact]
    public async Task The_crowd_is_only_for_this_game()
    {
        var (_, crowd, _) = Engine();
        Assert.Equal(GameFailure.NotFound, (await crowd.GetAsync(12345, Me, CancellationToken.None)).Failure);
    }

    [Fact]
    public async Task No_grid_when_too_few_teams()
    {
        await using var ctx = _db.NewContext();
        await ctx.Teams.Where(t => t.ExternalId == "E" || t.ExternalId == "F" || t.ExternalId == "G").ExecuteUpdateAsync(s => s.SetProperty(t => t.ActiveTo, 1990));
        var game = new BothBenchesGame(ctx);
        var league = await ctx.Leagues.SingleAsync();
        Assert.Null(await game.GenerateAsync(new GenerationContext(league, new DateOnly(2026, 1, 1), new HashSet<int>(), new Random(1)), CancellationToken.None));
    }

    [Fact]
    public async Task No_grid_when_its_squares_share_too_few_different_players()
    {
        // A league of six teams whose only shared players are three journeymen who played for all six: every square has
        // three answers, but a player fills one square, so at most three squares could ever be filled.
        using var db = new TestDb();
        await using var ctx = db.NewContext();
        var league = new League { Code = "nba", Name = "NBA", Sport = "Basketball" };
        var teams = "UVWXYZ".Select(c => new Team { League = league, ExternalId = $"{c}", Abbreviation = $"{c}{c}{c}", City = $"City {c}", Name = $"Team {c}" }).ToList();
        ctx.Teams.AddRange(teams);
        for (var i = 1; i <= 3; i++)
        {
            var player = new Player { League = league, ExternalId = $"j{i}", FirstName = "J", LastName = $"{i}", FullName = $"Journeyman {i}", NormalizedName = $"journeyman {i}", Popularity = 50, UpdatedAt = GameWorld.Start };
            foreach (var (team, order) in teams.Select((t, o) => (t, o))) player.Stints.Add(new PlayerTeamStint { Team = team, StartSeason = 2000 + order, Seasons = 1, Order = order });
            ctx.Players.Add(player);
        }
        await ctx.SaveChangesAsync();

        var game = new BothBenchesGame(ctx);
        Assert.Null(await game.GenerateAsync(new GenerationContext(league, new DateOnly(2026, 1, 1), new HashSet<int>(), new Random(1)), CancellationToken.None));
    }

    [Fact]
    public async Task A_recent_grid_is_not_made_again_while_another_can_be()
    {
        await using var ctx = _db.NewContext();
        var game = new BothBenchesGame(ctx);
        var league = await ctx.Leagues.SingleAsync();
        var first = await game.GenerateAsync(new GenerationContext(league, new DateOnly(2026, 1, 1), new HashSet<int>(), new Random(3)), CancellationToken.None);
        var key = JsonNode.Parse(first!.SecretJson)!["key"]!.GetValue<string>();
        // With the same seed the grid would come round again; the recent secret keeps it away.
        var second = await game.GenerateAsync(new GenerationContext(league, new DateOnly(2026, 1, 2), new HashSet<int>(), new Random(3), [first.SecretJson]), CancellationToken.None);
        Assert.NotEqual(key, JsonNode.Parse(second!.SecretJson)!["key"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_grid_repeats_rather_than_none_at_all()
    {
        await using var ctx = _db.NewContext();
        await ctx.Teams.Where(t => t.ExternalId == "G").ExecuteUpdateAsync(s => s.SetProperty(t => t.ActiveTo, 1990));
        var game = new BothBenchesGame(ctx);
        var league = await ctx.Leagues.SingleAsync();
        var first = await game.GenerateAsync(new GenerationContext(league, new DateOnly(2026, 1, 1), new HashSet<int>(), new Random(3)), CancellationToken.None);
        // Six teams make one set of six: the only grid there is comes round again.
        var second = await game.GenerateAsync(new GenerationContext(league, new DateOnly(2026, 1, 2), new HashSet<int>(), new Random(3), [first!.SecretJson]), CancellationToken.None);
        Assert.NotNull(second);
    }

    [Fact]
    public async Task A_second_practice_round_reuses_the_league_until_an_import_changes_it()
    {
        var reads = QueryCounter.WholeLeagueLines();
        await using var app = AppServices.Build(_db, _clock, reads);
        Task<GameOutcome<GameState>> Practice() => app.RequestAsync((GameService s) => s.StartPracticeAsync(Slug, CancellationToken.None));

        Assert.True((await Practice()).Ok);
        var first = reads.Count;
        Assert.True(first > 0);
        Assert.True((await Practice()).Ok);
        Assert.Equal(first, reads.Count);

        await using (var db = _db.NewContext())
        {
            db.ImportRuns.Add(new ImportRun { Source = "history", LeagueCode = "nba", StartedAt = GameWorld.Start, FinishedAt = GameWorld.Start, Status = ImportStatus.Succeeded });
            await db.SaveChangesAsync();
        }
        Assert.True((await Practice()).Ok);
        Assert.True(reads.Count > first);
    }

    /// <summary>Finishes the grid for <paramref name="count"/> other players, each naming the same player in square 0 and nothing else.</summary>
    private async Task OthersFinish(GameState state, string prefix, int count, int playerId)
    {
        await using var db = _db.NewContext();
        var guesses = JsonSerializer.Serialize(new[] { new GuessRecord(playerId, "Popular", null, true, null, Place: "0") }, Web);
        for (var i = 0; i < count; i++)
            db.UserResults.Add(new UserResult { UserKey = $"{prefix}-{i}", PuzzleId = state.PuzzleId, GuessesJson = guesses, StartedAt = GameWorld.Start, CompletedAt = GameWorld.Start });
        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task A_big_crowd_is_added_up_once_a_minute_and_never_counts_the_player_asking()
    {
        var (service, _, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        await OthersFinish(state, "early", 200, Fits(state, 0));
        await Guess(service, state, 0, Fits(state, 0));
        await service.GiveUpAsync(Slug, state.PuzzleId, Me, CancellationToken.None);

        var reads = QueryCounter.EveryonesResults();
        await using var app = AppServices.Build(_db, _clock, reads);
        async Task<GridCrowd> Crowd(string who) => (await app.RequestAsync((BothBenchesCrowd c) => c.GetAsync(state.PuzzleId, who, CancellationToken.None))).Result!;

        // My own grid is in the totals, and taken out of what I see.
        var mine = await Crowd(Me);
        Assert.Equal((200, 200, 100), (mine.Plays, mine.Squares[0].Filled, mine.Squares[0].Percent));
        Assert.Equal(200, mine.Squares[0].Mine!.Count);
        Assert.Equal(1, reads.Count);

        // Someone who finishes after the totals were read sees everyone in them, with a pick of their own nobody named.
        await Guess(service, state, 0, Fits(state, 0, 2), You);
        await service.GiveUpAsync(Slug, state.PuzzleId, You, CancellationToken.None);
        var yours = await Crowd(You);
        Assert.Equal((201, 0, 100), (yours.Plays, yours.Squares[0].Mine!.Count, yours.DeepCuts));
        Assert.Equal(1, reads.Count);

        _clock.Advance(TimeSpan.FromMinutes(2));
        Assert.Equal(201, (await Crowd(Me)).Plays);
        Assert.Equal(2, reads.Count);
    }

    [Fact]
    public async Task Another_puzzles_crowd_does_not_drop_totals_still_being_read()
    {
        var cache = new CrowdTotalsCache(_clock);
        var totals = new CrowdTotals(Enumerable.Range(1, CrowdTotalsCache.KeptFrom).ToHashSet(), []);
        var finish = new TaskCompletionSource();
        var reads = 0;
        async Task<CrowdTotals> Read(CancellationToken _)
        {
            reads++;
            await finish.Task;
            return totals;
        }

        var first = cache.GetAsync(1, Read, CancellationToken.None);
        await cache.GetAsync(2, _ => Task.FromResult(totals), CancellationToken.None);
        var second = cache.GetAsync(1, Read, CancellationToken.None);
        finish.SetResult();

        Assert.Same(totals, await first);
        Assert.Same(totals, await second);
        Assert.Equal(1, reads);
    }

    [Fact]
    public async Task A_small_crowd_counts_a_grid_as_soon_as_it_is_finished()
    {
        var (service, _, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        await Guess(service, state, 0, Fits(state, 0));
        await service.GiveUpAsync(Slug, state.PuzzleId, Me, CancellationToken.None);
        await using var app = AppServices.Build(_db, _clock);
        async Task<GridCrowd> Crowd() => (await app.RequestAsync((BothBenchesCrowd c) => c.GetAsync(state.PuzzleId, Me, CancellationToken.None))).Result!;

        Assert.Equal(0, (await Crowd()).Plays);
        await OthersFinish(state, "friend", 1, Fits(state, 0));
        Assert.Equal(1, (await Crowd()).Plays);
    }
}
