using System.Text.Json;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using KnowBall.Application.Games;
using KnowBall.Application.Games.CareerPath;
using KnowBall.Application.Games.WhoHadMore;
using KnowBall.Application.Import;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

public class WhoHadMoreGameTests : IDisposable
{
    private const string Me = "player-one-1234";
    private const string Slug = WhoHadMoreGame.GameSlug;

    private readonly TestDb _db = new();
    private readonly FakeTimeProvider _clock = new(GameWorld.Start);

    public WhoHadMoreGameTests()
    {
        using var ctx = _db.NewContext();
        var nba = new League { Code = "nba", Name = "NBA", Sport = "Basketball" };
        var nfl = new League { Code = "nfl", Name = "NFL", Sport = "Football" };
        ctx.Leagues.AddRange(nba, nfl);

        // Forty basketball players in one era, scoring from 8 to 27.5 a game over 10 seasons of 50 to 82 games, so every stat
        // has players at every distance. Every fifth was an All-Star a few times.
        for (var i = 0; i < 40; i++)
        {
            var player = NewPlayer(nba, $"b{i}", $"Hoop Player{i}", popularity: 90 - i, from: 2000 + i % 6);
            for (var season = 0; season < 10; season++)
                player.SeasonStats.Add(new PlayerSeasonStat
                {
                    Season = player.FromYear!.Value + season, Games = 50 + (i * 7 + season) % 33, PointsPerGame = 8 + i * 0.5, ReboundsPerGame = 3 + i * 0.2,
                    AssistsPerGame = 2 + i * 0.15,
                });
            if (i % 5 == 0)
                for (var year = 0; year < 1 + i / 5; year++) player.Awards.Add(new Award { Season = player.FromYear!.Value + year, Type = AwardTypes.AllStar });
            ctx.Players.Add(player);
        }

        // The best-known player of all, whose lines start years after his first season: half a career, never used.
        var partial = NewPlayer(nba, "partial", "Half Career", popularity: 100, from: 1995);
        partial.SeasonStats.Add(new PlayerSeasonStat { Season = 2003, Games = 82, PointsPerGame = 30, ReboundsPerGame = 9, AssistsPerGame = 9 });
        ctx.Players.Add(partial);

        // Football: passers, rushers and receivers, totals kept in the card JSON.
        for (var i = 0; i < 30; i++)
        {
            var player = NewPlayer(nfl, $"f{i}", $"Grid Player{i}", popularity: 80 - i, from: 2005 + i % 4);
            var kind = i % 3;
            for (var season = 0; season < 8; season++)
            {
                var stats = kind switch
                {
                    0 => $$"""{"pyd":{{1500 + i * 120}},"ptd":{{10 + i}}}""",
                    1 => $$"""{"ryd":{{400 + i * 40}},"rtd":{{3 + i / 3}}}""",
                    _ => $$"""{"rec":{{30 + i * 2}},"wyd":{{400 + i * 45}},"wtd":{{2 + i / 4}}}""",
                };
                player.SeasonStats.Add(new PlayerSeasonStat { Season = player.FromYear!.Value + season, Games = 16, StatsJson = stats });
            }
            ctx.Players.Add(player);
        }

        // The best-known passer, whose roster lines go back to 1995 with no stats until 1999: half a career, never used.
        var early = NewPlayer(nfl, "early", "Early Passer", popularity: 100, from: 1995);
        for (var season = 1995; season < 1999; season++) early.SeasonStats.Add(new PlayerSeasonStat { Season = season, StatsJson = "{}" });
        for (var season = 1999; season < 2004; season++)
            early.SeasonStats.Add(new PlayerSeasonStat { Season = season, Games = 16, StatsJson = """{"pyd":4000,"ptd":30}""" });
        ctx.Players.Add(early);
        ctx.SaveChanges();
    }

    private static Player NewPlayer(League league, string id, string name, double popularity, int from) => new()
    {
        League = league, ExternalId = id, FirstName = name.Split(' ')[0], LastName = name.Split(' ')[1], FullName = name,
        NormalizedName = name.ToLowerInvariant(), Popularity = popularity, FromYear = from, Position = "G", UpdatedAt = GameWorld.Start,
    };

    public void Dispose() => _db.Dispose();

    private (GameService Service, PuzzleScheduler Scheduler) Engine(int seed = 1)
    {
        var ctx = _db.NewContext();
        var calendar = new PuzzleCalendar(_clock);
        var registry = new GameRegistry([new WhoHadMoreGame(ctx), new CareerPathGame(ctx)]);
        var scheduler = new PuzzleScheduler(ctx, calendar, _clock, NullLogger<PuzzleScheduler>.Instance) { Random = new Random(seed) };
        return (new GameService(ctx, registry, scheduler, calendar, _clock), scheduler);
    }

    private static readonly JsonSerializerOptions Web = new(JsonSerializerDefaults.Web);

    private MatchupSecret Secret(int puzzleId)
    {
        using var ctx = _db.NewContext();
        return JsonSerializer.Deserialize<MatchupSecret>(ctx.Puzzles.Single(p => p.Id == puzzleId).SecretJson, Web)!;
    }

    private static string Winner(MatchupAnswer round) => round.Winner == 0 ? WhoHadMoreGame.Left : WhoHadMoreGame.Right;
    private static string Loser(MatchupAnswer round) => round.Winner == 0 ? WhoHadMoreGame.Right : WhoHadMoreGame.Left;

    private static double Number(string shown) => double.Parse(shown.Replace(",", ""), System.Globalization.CultureInfo.InvariantCulture);

    [Fact]
    public async Task A_day_is_ten_matchups_of_twenty_different_players_with_the_numbers_kept_back()
    {
        var (service, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        var payload = JsonSerializer.Deserialize<MatchupPayload>(state.Payload.ToJsonString(), Web)!;
        var secret = Secret(state.PuzzleId);

        Assert.Equal(WhoHadMoreGame.Rounds, payload.Rounds.Count);
        Assert.Equal(20, payload.Rounds.SelectMany(r => r.Players).Select(p => p.PlayerId).Distinct().Count());
        Assert.DoesNotContain("value", state.Payload.ToJsonString(), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("winner", state.Payload.ToJsonString(), StringComparison.OrdinalIgnoreCase);
        Assert.Null(state.Answer);
        Assert.Equal(10, state.MaxGuesses);

        // The half career is never in it, though he is the best-known player of all.
        Assert.DoesNotContain(payload.Rounds.SelectMany(r => r.Players), p => p.Name == "Half Career");

        // No stat more than twice a day, never twice running, and the secret's ids match the payload's sides.
        Assert.All(secret.Rounds.GroupBy(r => r.Key), g => Assert.True(g.Count() <= WhoHadMoreGame.MaxRoundsPerStat, g.Key));
        Assert.All(secret.Rounds.Zip(secret.Rounds.Skip(1)), pair => Assert.NotEqual(pair.First.Key, pair.Second.Key));
        Assert.All(secret.Rounds.Zip(payload.Rounds), pair =>
        {
            Assert.Equal(pair.First.PlayerIds, pair.Second.Players.Select(p => p.PlayerId));
            Assert.Equal(pair.First.Stat, pair.Second.Stat);
        });
    }

    [Fact]
    public async Task Matchups_start_far_apart_and_close_in_and_the_winner_is_the_bigger_number()
    {
        for (var seed = 1; seed <= 5; seed++)
        {
            var (_, scheduler) = Engine(seed);
            var puzzle = await scheduler.CreatePracticeAsync(new WhoHadMoreGame(_db.NewContext()), CancellationToken.None);
            Assert.NotNull(puzzle);
            var secret = Secret(puzzle.Id);
            for (var round = 0; round < secret.Rounds.Count; round++)
            {
                var r = secret.Rounds[round];
                var (a, b) = (Number(r.Values[0]), Number(r.Values[1]));
                Assert.Equal(a > b ? 0 : 1, r.Winner);
                var (min, max) = WhoHadMoreGame.GapFor(round);
                var gap = WhoHadMoreGame.Gap(a, b);
                Assert.InRange(gap, min, max);
                // Basketball's career totals are worked out from averages, so they are said to be about.
                Assert.Equal(r.Key is "nba:pts" or "nba:reb" or "nba:ast", r.Approximate);
            }
            Assert.True(WhoHadMoreGame.GapFor(0).Min > WhoHadMoreGame.GapFor(9).Max);
        }
    }

    [Fact]
    public async Task Right_picks_score_until_the_second_miss_ends_the_day_and_five_win_it()
    {
        var (service, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        var secret = Secret(state.PuzzleId);

        // The first miss costs a life, not the day.
        var slip = (await service.GuessPlaceAsync(Slug, state.PuzzleId, Loser(secret.Rounds[0]), Me, CancellationToken.None)).Result!;
        Assert.Equal(GameStatus.Playing, slip.Status);
        Assert.Null(slip.Answer);

        for (var round = 1; round < 6; round++)
        {
            state = (await service.GuessPlaceAsync(Slug, state.PuzzleId, Winner(secret.Rounds[round]), Me, CancellationToken.None)).Result!;
            Assert.Equal(GameStatus.Playing, state.Status);
            var pick = state.Guesses[^1];
            Assert.True(pick.Correct);
            Assert.Equal(secret.Rounds[round].PlayerIds[secret.Rounds[round].Winner], pick.PlayerId);
            Assert.Equal(round, (int)pick.Feedback!["round"]!);
            Assert.Equal(secret.Rounds[round].Values, pick.Feedback["values"]!.AsArray().Select(v => (string)v!));
        }
        Assert.Null(state.Answer);

        var missed = await service.GuessPlaceAsync(Slug, state.PuzzleId, Loser(secret.Rounds[6]), Me, CancellationToken.None);
        Assert.Equal(GameStatus.Won, missed.Result!.Status);
        Assert.False(missed.Result.Guesses[^1].Correct);
        Assert.Equal(10, missed.Result.Answer!["rounds"]!.AsArray().Count);

        var after = await service.GuessPlaceAsync(Slug, state.PuzzleId, Winner(secret.Rounds[7]), Me, CancellationToken.None);
        Assert.Equal(GameFailure.Conflict, after.Failure);

        var stats = (await service.GetStatsAsync(Me, CancellationToken.None)).Single(s => s.Game == Slug && s.League == "nba");
        Assert.Equal((1, 1, 5), (stats.Played, stats.Wins, stats.TotalPoints));
        Assert.Equal(1, stats.Distribution[4]);
    }

    [Fact]
    public async Task Two_misses_before_five_lose_and_ten_right_is_perfect()
    {
        var (service, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        var secret = Secret(state.PuzzleId);

        for (var round = 0; round < 4; round++)
            state = (await service.GuessPlaceAsync(Slug, state.PuzzleId, Winner(secret.Rounds[round]), Me, CancellationToken.None)).Result!;
        state = (await service.GuessPlaceAsync(Slug, state.PuzzleId, Loser(secret.Rounds[4]), Me, CancellationToken.None)).Result!;
        Assert.Equal(GameStatus.Playing, state.Status);
        state = (await service.GuessPlaceAsync(Slug, state.PuzzleId, Loser(secret.Rounds[5]), Me, CancellationToken.None)).Result!;
        Assert.Equal(GameStatus.Lost, state.Status);

        const string other = "player-two-5678";
        foreach (var round in secret.Rounds)
            state = (await service.GuessPlaceAsync(Slug, state.PuzzleId, Winner(round), other, CancellationToken.None)).Result!;
        Assert.Equal(GameStatus.Won, state.Status);
        Assert.Equal(10, state.Guesses.Count(g => g.Correct));
    }

    [Fact]
    public async Task Picks_are_sides_a_named_player_or_another_letter_is_turned_away_and_a_retry_counts_once()
    {
        var (service, _) = Engine();
        var state = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        var secret = Secret(state.PuzzleId);

        var named = await service.GuessAsync(Slug, state.PuzzleId, secret.Rounds[0].PlayerIds[0], Me, CancellationToken.None);
        Assert.Equal((GameFailure.Invalid, "Tap the player who had more."), (named.Failure, named.Error));
        Assert.Equal(GameFailure.Invalid, (await service.GuessPlaceAsync(Slug, state.PuzzleId, "C", Me, CancellationToken.None)).Failure);

        var receipt = Guid.NewGuid();
        var first = await service.GuessPlaceAsync(Slug, state.PuzzleId, Winner(secret.Rounds[0]).ToLowerInvariant(), Me, CancellationToken.None, receipt);
        var again = await service.GuessPlaceAsync(Slug, state.PuzzleId, Winner(secret.Rounds[0]), Me, CancellationToken.None, receipt);
        Assert.Single(again.Result!.Guesses);
        Assert.Equal(first.Result!.Guesses[0].Place, again.Result.Guesses[0].Place);
        var other = await service.GuessPlaceAsync(Slug, state.PuzzleId, Loser(secret.Rounds[0]), Me, CancellationToken.None, receipt);
        Assert.Equal(GameFailure.Conflict, other.Failure);
    }

    [Fact]
    public async Task Football_compares_like_with_like_from_the_card_totals()
    {
        var (_, scheduler) = Engine();
        var puzzle = await scheduler.CreatePracticeAsync(new WhoHadMoreGame(_db.NewContext()), CancellationToken.None, "nfl");
        Assert.NotNull(puzzle);
        var secret = Secret(puzzle.Id);
        using var ctx = _db.NewContext();
        var names = ctx.Players.Where(p => p.ExternalId.StartsWith("f")).ToDictionary(p => p.Id, p => int.Parse(p.ExternalId[1..]) % 3);
        Assert.All(secret.Rounds, r =>
        {
            Assert.StartsWith("nfl:", r.Key);
            Assert.False(r.Approximate);
            // Both sides of a passing matchup are passers, and so on: the minimums keep the others out.
            Assert.Equal(names[r.PlayerIds[0]], names[r.PlayerIds[1]]);
        });
        // The passer whose stats start years after his roster lines is never in it.
        var early = ctx.Players.Single(p => p.ExternalId == "early").Id;
        Assert.DoesNotContain(secret.Rounds, r => r.PlayerIds.Contains(early));
    }

    [Fact]
    public void A_player_still_adding_to_his_total_is_not_put_just_behind_another()
    {
        var points = StatCategory.For("nba").Single(s => s.Key == "nba:pts");
        var games = StatCategory.For("nba").Single(s => s.Key == "nba:gp");
        var best = StatCategory.For("nba").Single(s => s.Key == "nba:best");
        // 20 a game over 80 games a season: 1,600 points a year, so about 500 in the month a puzzle can wait.
        Contender Scorer(int from, int to) => Contender.From(new Career(new Player { FullName = "P" },
            Enumerable.Range(from, to - from + 1).Select(y => new SeasonLine(y, 80, 20, 5, 5, new Dictionary<string, double>())).ToList(), 0), StatCategory.For("nba"));
        var active = Scorer(2020, 2026);
        var retired = Scorer(2008, 2015);

        Assert.False(WhoHadMoreGame.LeadHolds(points, (active, 11200), (retired, 11500), 2026));
        Assert.True(WhoHadMoreGame.LeadHolds(points, (active, 11200), (retired, 12800), 2026));
        Assert.False(WhoHadMoreGame.LeadHolds(games, (retired, 580), (active, 560), 2026));
        // The one behind has retired, so his number never moves; nor does a stat that is not a running total.
        Assert.True(WhoHadMoreGame.LeadHolds(points, (retired, 11200), (active, 11500), 2026));
        Assert.True(WhoHadMoreGame.LeadHolds(best, (active, 20), (retired, 22), 2026));
    }

    [Fact]
    public async Task Players_rest_between_days_when_the_pool_allows()
    {
        var (service, _) = Engine();
        var first = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;
        _clock.Advance(TimeSpan.FromDays(1));
        var second = (await service.GetDailyAsync(Slug, Me, CancellationToken.None)).Result!;

        var yesterday = Secret(first.PuzzleId).Rounds.SelectMany(r => r.PlayerIds).ToHashSet();
        var today = Secret(second.PuzzleId).Rounds.SelectMany(r => r.PlayerIds).ToHashSet();
        Assert.NotEqual(first.PuzzleId, second.PuzzleId);
        Assert.Empty(yesterday.Intersect(today));
    }

    [Fact]
    public async Task A_league_without_enough_players_has_no_puzzle()
    {
        using var ctx = _db.NewContext();
        var game = new WhoHadMoreGame(ctx);
        var mlb = new League { Code = "mlb", Name = "MLB", Sport = "Baseball" };
        ctx.Leagues.Add(mlb);
        await ctx.SaveChangesAsync();
        Assert.Null(await game.GenerateAsync(new GenerationContext(mlb, new DateOnly(2026, 1, 1), new HashSet<int>(), new Random(1)), CancellationToken.None));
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
}
