using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Microsoft.Extensions.Time.Testing;
using KnowBall.Application.Games;
using KnowBall.Application.Games.DraftClass;
using KnowBall.Application.Games.TeamPhoto;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

public class DraftClassGameTests : IDisposable
{
    private const string Me = "player-one-1234";
    private const string Slug = DraftClassGame.GameSlug;

    private readonly TestDb _db = new();
    private readonly FakeTimeProvider _clock = new(GameWorld.Start);
    private readonly Dictionary<string, Player> _players = [];

    public DraftClassGameTests()
    {
        using var ctx = _db.NewContext();
        var nba = new League { Code = "nba", Name = "NBA", Sport = "Basketball" };
        var nfl = new League { Code = "nfl", Name = "NFL", Sport = "Football" };
        var mlb = new League { Code = "mlb", Name = "MLB", Sport = "Baseball" };
        var nhl = new League { Code = "nhl", Name = "NHL", Sport = "Hockey" };

        // 2003: eight drafted players, enough for a board spread three picks apart.
        Add(ctx, nba, "LeBron James", 2003, 1, 99, from: 2003);
        Add(ctx, nba, "Darko Milicic", 2003, 2, 20, from: 2003, to: 2012);
        Add(ctx, nba, "Carmelo Anthony", 2003, 3, 85, from: 2003, to: 2021);
        Add(ctx, nba, "Chris Bosh", 2003, 4, 80, from: 2003, to: 2015);
        Add(ctx, nba, "Dwyane Wade", 2003, 5, 90, from: 2003, to: 2018);
        Add(ctx, nba, "Kirk Hinrich", 2003, 7, 30, from: 2003, to: 2016);
        Add(ctx, nba, "David West", 2003, 18, 35, from: 2003, to: 2017);
        Add(ctx, nba, "Kyle Korver", 2003, 51, 40, from: 2003, to: 2019);
        // 2009: five.
        Add(ctx, nba, "Blake Griffin", 2009, 1, 70, from: 2009, to: 2022);
        Add(ctx, nba, "James Harden", 2009, 3, 92, from: 2009);
        Add(ctx, nba, "Stephen Curry", 2009, 7, 98, from: 2009);
        Add(ctx, nba, "DeMar DeRozan", 2009, 9, 75, from: 2009);
        Add(ctx, nba, "Jrue Holiday", 2009, 17, 60, from: 2009);
        // Too small a class, a class from this year, and a pick who never played: none make a board.
        Add(ctx, nba, "Small One", 2015, 1, 50, from: 2015);
        Add(ctx, nba, "Small Two", 2015, 2, 50, from: 2015);
        foreach (var (name, pick) in new[] { ("Rookie A", 1), ("Rookie B", 4), ("Rookie C", 8), ("Rookie D", 12), ("Rookie E", 20) })
            Add(ctx, nba, name, 2026, pick, 50, from: 2026);
        Add(ctx, nba, "Never Played", 2009, 30, 99, from: null);

        // An NFL class with a kicker among six, so five are left without him.
        Add(ctx, nfl, "Pat Thrower", 2017, 10, 99, from: 2017, position: "QB");
        Add(ctx, nfl, "Run Back", 2017, 4, 70, from: 2017, position: "RB");
        Add(ctx, nfl, "Edge Rusher", 2017, 1, 75, from: 2017, position: "DE");
        Add(ctx, nfl, "Wide Out", 2017, 21, 60, from: 2017, position: "WR");
        Add(ctx, nfl, "Tight End", 2017, 40, 50, from: 2017, position: "TE");
        Add(ctx, nfl, "Big Leg", 2017, 60, 100, from: 2017, position: "K");

        // An MLB class, and one from before the draft's first year that never makes a board.
        foreach (var (name, pick) in new[] { ("Cole Arm", 1), ("Lindor Glove", 8), ("Springer Bat", 11), ("Bradley Field", 23), ("Gray Hurler", 18), ("Mookie Late", 172) })
            Add(ctx, mlb, name, 2011, pick, 60, from: 2013, position: "SS");
        foreach (var (name, pick) in new[] { ("Old Timer A", 1), ("Old Timer B", 5), ("Old Timer C", 10), ("Old Timer D", 15), ("Old Timer E", 20) })
            Add(ctx, mlb, name, DraftClassGame.MlbFirstClass - 1, pick, 99, from: 1966, to: 1975, position: "P");
        // An NHL class, and one from the Amateur Draft years before the Entry Draft.
        foreach (var (name, pick) in new[] { ("Puck Mover", 1), ("Two Way", 2), ("Net Front", 9), ("Stay Home", 16), ("Late Bloomer", 45) })
            Add(ctx, nhl, name, 2015, pick, 70, from: 2015, position: "C");
        foreach (var (name, pick) in new[] { ("Amateur A", 1), ("Amateur B", 4), ("Amateur C", 8), ("Amateur D", 12), ("Amateur E", 16) })
            Add(ctx, nhl, name, DraftClassGame.NhlFirstClass - 1, pick, 99, from: 1979, to: 1990, position: "D");

        var lebron = _players["LeBron James"];
        lebron.Awards.AddRange(Enumerable.Range(2008, 4).Select(s => new Award { Season = s, Type = "MVP" }));
        lebron.Awards.AddRange(Enumerable.Range(2004, 20).Select(s => new Award { Season = s, Type = "AllStar" }));
        foreach (var season in Enumerable.Range(2003, 22)) lebron.SeasonStats.Add(new PlayerSeasonStat { Season = season, Games = 70 });
        // Every NBA pick starts in Cleveland; LeBron's later stop in Miami is not his first team.
        var cavs = new Team { League = nba, ExternalId = "cle", City = "Cleveland", Name = "Cavaliers", Abbreviation = "CLE", LogoUrl = "https://logos/cle.svg" };
        var heat = new Team { League = nba, ExternalId = "mia", City = "Miami", Name = "Heat", Abbreviation = "MIA" };
        foreach (var player in _players.Values.Where(p => p.League == nba))
            player.Stints.Add(new PlayerTeamStint { Team = cavs, StartSeason = player.DraftYear!.Value, Order = 1 });
        lebron.Stints.Add(new PlayerTeamStint { Team = heat, StartSeason = 2010, Order = 2 });
        _players["Pat Thrower"].Awards.AddRange([new Award { Season = 2018, Type = "AllPro1" }, new Award { Season = 2019, Type = "ProBowl" }, new Award { Season = 2020, Type = "ProBowl" }]);
        ctx.SaveChanges();
    }

    public void Dispose() => _db.Dispose();

    private void Add(Microsoft.EntityFrameworkCore.DbContext ctx, League league, string name, int year, int pick, double popularity, int? from, int? to = null, string position = "G")
    {
        var space = name.IndexOf(' ');
        var player = new Player
        {
            League = league, ExternalId = name.ToLowerInvariant().Replace(' ', '-'), FirstName = name[..space], LastName = name[(space + 1)..],
            FullName = name, NormalizedName = name.ToLowerInvariant(), Position = position, College = "State", Popularity = popularity,
            DraftYear = year, DraftNumber = pick, FromYear = from, ToYear = to ?? (from is null ? null : 2025), IsActive = to is null,
            HeadshotUrl = $"https://heads/{name.Replace(' ', '-')}.png",
        };
        _players[name] = player;
        ctx.Add(player);
    }

    private (GameService Service, PuzzleScheduler Scheduler, Infrastructure.Persistence.TriviaDbContext Ctx) Engine(int seed = 1)
    {
        var ctx = _db.NewContext();
        var calendar = new PuzzleCalendar(_clock);
        var registry = new GameRegistry([new DraftClassGame(ctx), new TeamPhotoGame(ctx)], Options.Create(new GameLeagueOptions { Leagues = "nba,nfl,mlb,nhl" }));
        var scheduler = new PuzzleScheduler(ctx, calendar, _clock, NullLogger<PuzzleScheduler>.Instance) { Random = new Random(seed) };
        return (new GameService(ctx, registry, scheduler, calendar, _clock), scheduler, ctx);
    }

    private async Task<GameState> Daily(string league = "nba", int seed = 1)
    {
        var (service, _, ctx) = Engine(seed);
        using (ctx)
        {
            var outcome = await service.GetDailyAsync(Slug, Me, default, league);
            Assert.True(outcome.Ok, outcome.Error);
            return outcome.Result!;
        }
    }

    private async Task<GameOutcome<GameState>> Submit(int puzzleId, IReadOnlyList<int> order, Guid? requestId = null)
    {
        var (service, _, ctx) = Engine();
        using (ctx) return await service.SubmitOrderAsync(Slug, puzzleId, order, Me, default, requestId);
    }

    private async Task<DraftSecret> Secret(int puzzleId)
    {
        await using var db = _db.NewContext();
        var puzzle = await db.Puzzles.SingleAsync(p => p.Id == puzzleId);
        return System.Text.Json.JsonSerializer.Deserialize<DraftSecret>(puzzle.SecretJson, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))!;
    }

    private static List<int> Board(GameState state) =>
        state.Payload["players"]!.AsArray().Select(p => p!["playerId"]!.GetValue<int>()).ToList();

    [Fact]
    public async Task The_board_shows_a_class_and_five_shuffled_players_but_no_picks()
    {
        var state = await Daily();
        var secret = await Secret(state.PuzzleId);

        Assert.Equal((3, GameStatus.Playing), (state.MaxGuesses, state.Status));
        Assert.Contains(state.Payload["year"]!.GetValue<int>(), new[] { 2003, 2009 });
        Assert.Equal(5, Board(state).Count);
        Assert.NotEqual(secret.Picks.Select(p => p.PlayerId), Board(state));
        Assert.Equal(secret.Picks.Select(p => p.PlayerId).Order(), Board(state).Order());
        Assert.Equal(secret.Picks.Select(p => p.Pick).Order(), secret.Picks.Select(p => p.Pick));
        Assert.DoesNotContain("pick", state.Payload.ToJsonString(), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("career", state.Payload.ToJsonString(), StringComparison.OrdinalIgnoreCase);
        Assert.Null(state.Answer);
        Assert.Null(state.Clues);
    }

    [Fact]
    public async Task Each_player_shows_with_his_first_team_and_its_logo()
    {
        var state = await Daily();
        var secret = await Secret(state.PuzzleId);

        foreach (var player in state.Payload["players"]!.AsArray())
        {
            Assert.Equal("Cleveland Cavaliers", player!["team"]!["name"]!.GetValue<string>());
            Assert.Equal("CLE", player["team"]!["abbreviation"]!.GetValue<string>());
            Assert.Equal("https://logos/cle.svg", player["team"]!["logoUrl"]!.GetValue<string>());
        }
        Assert.All(secret.Picks, p => Assert.Equal("CLE", p.Team?.Abbreviation));

        var lebron = new Player { Stints = [new PlayerTeamStint { Team = new Team { City = "Miami", Name = "Heat", Abbreviation = "MIA" }, StartSeason = 2010, Order = 2 }, new PlayerTeamStint { Team = new Team { City = "Cleveland", Name = "Cavaliers", Abbreviation = "CLE" }, StartSeason = 2003, Order = 1 }] };
        Assert.Equal(new DraftTeam("Cleveland Cavaliers", "CLE", null), DraftClassGame.FirstTeam(lebron));
        Assert.Null(DraftClassGame.FirstTeam(new Player()));
    }

    [Fact]
    public void A_board_spreads_its_picks_at_least_three_apart_when_the_class_allows()
    {
        var pool = new[] { 1, 2, 3, 4, 5, 7, 18, 51 }.Select((pick, i) => new DraftClassGame.Prospect(i, 2003, pick, 50)).ToList();
        for (var seed = 0; seed < 50; seed++)
        {
            var picks = DraftClassGame.Board(pool, new Random(seed))!.Select(p => p.Pick).Order().ToList();
            Assert.Equal(5, picks.Count);
            Assert.All(picks.Zip(picks.Skip(1)), pair => Assert.True(pair.Second - pair.First >= DraftClassGame.MinGap));
        }

        // Too bunched for that, it settles for five different picks; with four it makes nothing.
        var bunched = Enumerable.Range(1, 5).Select(i => new DraftClassGame.Prospect(i, 2009, i, 50)).ToList();
        Assert.Equal([1, 2, 3, 4, 5], DraftClassGame.Board(bunched, new Random(1))!.Select(p => p.Pick).Order());
        Assert.Null(DraftClassGame.Board(bunched.Take(4).ToList(), new Random(1)));
    }

    [Fact]
    public async Task Only_classes_of_five_players_who_played_from_before_this_year_are_used_and_a_class_waits_its_turn()
    {
        var (_, scheduler, ctx) = Engine();
        using (ctx)
        {
            var game = new DraftClassGame(ctx);
            Assert.Equal(4, await scheduler.FillQueueAsync(game, 4, default));
        }

        await using var db = _db.NewContext();
        var secrets = (await db.Puzzles.OrderBy(p => p.Date).Select(p => p.SecretJson).ToListAsync())
            .Select(s => JsonNode.Parse(s)!).ToList();
        var years = secrets.Select(s => s["key"]!.GetValue<string>()).ToList();
        Assert.All(years, y => Assert.Contains(y, new[] { "2003", "2009" }));
        // The two classes take turns rather than one coming round twice in a row.
        Assert.NotEqual(years[0], years[1]);
        Assert.Equal(years[0], years[2]);
        var never = _players["Never Played"].Id;
        Assert.All(secrets, s => Assert.DoesNotContain(never, s["picks"]!.AsArray().Select(p => p!["playerId"]!.GetValue<int>())));
    }

    [Fact]
    public async Task Each_try_marks_every_player_in_place_one_off_or_further_and_the_right_order_wins()
    {
        var state = await Daily();
        var right = (await Secret(state.PuzzleId)).Picks.Select(p => p.PlayerId).ToList();

        // Swap the first two and the last two: four one place off, the middle one in place.
        var guess = new List<int> { right[1], right[0], right[2], right[4], right[3] };
        var first = (await Submit(state.PuzzleId, guess)).Result!;
        var feedback = first.Guesses.Single().Feedback!;
        Assert.Equal(guess, feedback["order"]!.AsArray().Select(n => n!.GetValue<int>()));
        Assert.Equal(["near", "near", "exact", "near", "near"], feedback["marks"]!.AsArray().Select(n => n!.GetValue<string>()));
        Assert.Equal((GameStatus.Playing, false), (first.Status, first.Guesses[0].Correct));

        var far = new List<int> { right[4], right[1], right[2], right[3], right[0] };
        var second = (await Submit(state.PuzzleId, far)).Result!;
        Assert.Equal(["far", "exact", "exact", "exact", "far"], second.Guesses[1].Feedback!["marks"]!.AsArray().Select(n => n!.GetValue<string>()));

        var won = (await Submit(state.PuzzleId, right)).Result!;
        Assert.Equal(GameStatus.Won, won.Status);
        var picks = won.Answer!["picks"]!.AsArray();
        Assert.Equal(right, picks.Select(p => p!["playerId"]!.GetValue<int>()));
        Assert.All(picks, p => Assert.False(string.IsNullOrEmpty(p!["career"]!.GetValue<string>())));

        var (service, _, ctx) = Engine();
        using (ctx)
        {
            var stats = (await service.GetStatsAsync(Me, default)).Single(s => s.Game == Slug && s.League == "nba");
            Assert.Equal((1, 1), (stats.Played, stats.Wins));
            Assert.Equal([0, 0, 1], stats.Distribution);
        }
    }

    [Fact]
    public async Task Three_wrong_orders_lose_and_reveal_the_picks()
    {
        var state = await Daily();
        var right = (await Secret(state.PuzzleId)).Picks.Select(p => p.PlayerId).ToList();
        int[][] wrong = [[right[1], right[0], right[2], right[3], right[4]], [right[0], right[2], right[1], right[3], right[4]], [right[4], right[3], right[2], right[1], right[0]]];

        GameState last = state;
        foreach (var order in wrong) last = (await Submit(state.PuzzleId, order)).Result!;

        Assert.Equal(GameStatus.Lost, last.Status);
        Assert.Equal(right, last.Answer!["picks"]!.AsArray().Select(p => p!["playerId"]!.GetValue<int>()));
        Assert.Equal(GameFailure.Conflict, (await Submit(state.PuzzleId, right)).Failure);
    }

    [Fact]
    public async Task An_order_must_be_this_boards_five_once_each_and_not_one_already_tried()
    {
        var state = await Daily();
        var board = Board(state);
        var outsider = _players["Small One"].Id;

        Assert.Equal(GameFailure.Invalid, (await Submit(state.PuzzleId, board.Take(4).ToList())).Failure);
        Assert.Equal(GameFailure.Invalid, (await Submit(state.PuzzleId, [board[0], board[0], board[1], board[2], board[3]])).Failure);
        Assert.Equal(GameFailure.Invalid, (await Submit(state.PuzzleId, [outsider, board[1], board[2], board[3], board[4]])).Failure);

        Assert.True((await Submit(state.PuzzleId, board)).Ok);
        var again = await Submit(state.PuzzleId, board);
        Assert.Equal((GameFailure.Invalid, "You already tried that order."), (again.Failure, again.Error));
    }

    [Fact]
    public async Task A_retried_order_is_saved_once_and_a_request_id_cannot_be_reused_for_another()
    {
        var state = await Daily();
        var board = Board(state);
        var id = Guid.NewGuid();

        var first = await Submit(state.PuzzleId, board, id);
        var retry = await Submit(state.PuzzleId, board, id);
        Assert.Single(retry.Result!.Guesses);
        Assert.Equal(first.Result!.Guesses.Single().Feedback!.ToJsonString(), retry.Result.Guesses.Single().Feedback!.ToJsonString());

        var other = await Submit(state.PuzzleId, [board[1], board[0], board[2], board[3], board[4]], id);
        Assert.Equal(GameFailure.Conflict, other.Failure);
        Assert.Equal(GameFailure.Invalid, (await Submit(state.PuzzleId, board, Guid.Empty)).Failure);
    }

    [Fact]
    public async Task Draft_class_takes_orders_not_names_and_the_other_games_take_names_not_orders()
    {
        var state = await Daily();
        var (service, _, ctx) = Engine();
        using (ctx)
        {
            var named = await service.GuessAsync(Slug, state.PuzzleId, Board(state)[0], Me, default);
            Assert.Equal(GameFailure.Invalid, named.Failure);
            var ordered = await service.SubmitOrderAsync(TeamPhotoGame.GameSlug, state.PuzzleId, Board(state), Me, default);
            Assert.Equal(GameFailure.Invalid, ordered.Failure);
            Assert.Equal(GameFailure.NotFound, (await service.SubmitOrderAsync("nope", state.PuzzleId, Board(state), Me, default)).Failure);
            Assert.Equal(GameFailure.NotFound, (await service.SubmitOrderAsync(Slug, 9999, Board(state), Me, default)).Failure);
        }
    }

    [Fact]
    public async Task The_nfl_edition_leaves_kickers_and_punters_off_the_board()
    {
        var state = await Daily("nfl");

        Assert.Equal(("nfl", 2017), (state.League, state.Payload["year"]!.GetValue<int>()));
        Assert.DoesNotContain(_players["Big Leg"].Id, Board(state));
        var names = state.Payload["players"]!.AsArray().Select(p => p!["position"]!.GetValue<string>()).Order();
        Assert.Equal(["DE", "QB", "RB", "TE", "WR"], names);
    }

    [Theory]
    [InlineData("mlb", 2011, "Mookie Late")]
    [InlineData("nhl", 2015, "Late Bloomer")]
    public async Task Mlb_and_nhl_editions_draw_from_their_own_classes_since_their_first_draft(string league, int year, string member)
    {
        for (var seed = 1; seed <= 4; seed++)
        {
            var state = await Daily(league, seed);
            Assert.Equal((league, year), (state.League, state.Payload["year"]!.GetValue<int>()));
            Assert.All(Board(state), id => Assert.Equal(league, _players.Values.Single(p => p.Id == id).League.Code));
        }
        Assert.Contains(_players[member].League.Code, new DraftClassGame(null!).Leagues);
    }

    [Fact]
    public void The_career_line_counts_seasons_and_the_biggest_honors()
    {
        var lebron = new Player { FromYear = 2003, Awards = [.. Enumerable.Range(0, 4).Select(_ => new Award { Type = "MVP" }), .. Enumerable.Range(0, 20).Select(_ => new Award { Type = "AllStar" }), new Award { Type = "ROY" }] };
        Assert.Equal("22 seasons · 4× MVP · 20× All-Star", DraftClassGame.Career(lebron, 22, league: "nba"));

        var rookie = new Player { FromYear = 2025, ToYear = 2025, Awards = [new Award { Type = "ROY" }] };
        Assert.Equal("1 season · Rookie of the Year", DraftClassGame.Career(rookie, 0, league: "nba"));

        var passer = new Player { FromYear = 2017, ToYear = 2025, IsHallOfFame = true, Awards = [new Award { Type = "AllPro1" }, new Award { Type = "ProBowl" }, new Award { Type = "ProBowl" }] };
        Assert.Equal("9 seasons · All-Pro · 2× Pro Bowl · Hall of Fame", DraftClassGame.Career(passer, 0, league: "nfl"));

        var ace = new Player { FromYear = 2008, Awards = [new Award { Type = "CyYoung" }, new Award { Type = "CyYoung" }, new Award { Type = "MVP" }, .. Enumerable.Range(0, 6).Select(_ => new Award { Type = "AllStar" }), new Award { Type = "GoldGlove" }] };
        Assert.Equal("16 seasons · MVP · 2× Cy Young", DraftClassGame.Career(ace, 16, league: "mlb"));
        var slugger = new Player { FromYear = 2015, Awards = [new Award { Type = "ROY" }, .. Enumerable.Range(0, 3).Select(_ => new Award { Type = "AllStar" })] };
        Assert.Equal("10 seasons · 3× All-Star · Rookie of the Year", DraftClassGame.Career(slugger, 10, league: "mlb"));

        var captain = new Player { FromYear = 2005, Awards = [new Award { Type = "MVP" }, new Award { Type = "ConnSmythe" }, new Award { Type = "StanleyCup" }, new Award { Type = "StanleyCup" }, new Award { Type = "ArtRoss" }] };
        Assert.Equal("19 seasons · Hart Trophy · Conn Smythe", DraftClassGame.Career(captain, 19, league: "nhl"));
        var blueliner = new Player { FromYear = 2015, Awards = [new Award { Type = "Norris" }, new Award { Type = "StanleyCup" }, new Award { Type = "ROY" }] };
        Assert.Equal("10 seasons · Norris Trophy · Stanley Cup", DraftClassGame.Career(blueliner, 10, league: "nhl"));

        Assert.Equal("Never played a season", DraftClassGame.Career(new Player(), 0, league: "nba"));
    }
}
