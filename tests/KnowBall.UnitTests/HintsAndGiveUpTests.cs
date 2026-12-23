using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Application.Games;
using KnowBall.Application.Games.BackOfTheCard;
using KnowBall.Application.Games.BornAndRaised;
using KnowBall.Application.Games.WhoHadMore;
using KnowBall.Application.Games.HomeField;
using KnowBall.Application.Games.CareerPath;
using KnowBall.Application.Games.DraftClass;
using KnowBall.Application.Games.PassItOn;
using KnowBall.Application.Games.ScoutingReport;
using KnowBall.Application.Games.TeamPhoto;
using KnowBall.Application.Games.TrophyRoom;
using KnowBall.Application.Games.WrongLocker;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

/// <summary>Giving up (a loss that reveals the answer) and hints that spend a guess.</summary>
public class HintsAndGiveUpTests : IDisposable
{
    private const string Me = "player-one-1234";
    private const string Career = CareerPathGame.GameSlug;
    private const string Scouting = ScoutingReportGame.GameSlug;

    private readonly GameWorld _world = new();

    public void Dispose() => _world.Dispose();

    private async Task<GameState> Daily(string game = Career)
    {
        using var engine = _world.NewEngine();
        var outcome = await engine.Service.GetDailyAsync(game, Me, default);
        Assert.True(outcome.Ok, outcome.Error);
        return outcome.Result!;
    }

    private async Task<GameOutcome<GameState>> GiveUp(int puzzleId, string game = Career)
    {
        using var engine = _world.NewEngine();
        return await engine.Service.GiveUpAsync(game, puzzleId, Me, default);
    }

    private async Task<GameOutcome<GameState>> Hint(int puzzleId, Guid? requestId = null, string game = Career)
    {
        using var engine = _world.NewEngine();
        return await engine.Service.HintAsync(game, puzzleId, Me, default, requestId ?? Guid.NewGuid());
    }

    private async Task<GameOutcome<GameState>> Guess(int puzzleId, int playerId, string game = Career)
    {
        using var engine = _world.NewEngine();
        return await engine.Service.GuessAsync(game, puzzleId, playerId, Me, default);
    }

    private async Task<int> AnswerId(int puzzleId)
    {
        await using var ctx = _world.Db.NewContext();
        return (await ctx.Puzzles.SingleAsync(p => p.Id == puzzleId)).AnswerPlayerId!.Value;
    }

    private async Task<int> WrongId(int puzzleId)
    {
        await using var ctx = _world.Db.NewContext();
        var secret = JsonDocument.Parse((await ctx.Puzzles.SingleAsync(p => p.Id == puzzleId)).SecretJson).RootElement;
        var accepted = secret.TryGetProperty("accepted", out var a) ? a.EnumerateArray().Select(e => e.GetInt32()).ToHashSet() : [await AnswerId(puzzleId)];
        return _world.Players.Values.First(p => !accepted.Contains(p.Id)).Id;
    }

    [Fact]
    public async Task Giving_up_ends_the_round_as_a_loss_and_reveals_the_answer()
    {
        var state = await Daily();
        await Guess(state.PuzzleId, await WrongId(state.PuzzleId));

        var outcome = await GiveUp(state.PuzzleId);

        Assert.True(outcome.Ok, outcome.Error);
        var lost = outcome.Result!;
        Assert.Equal((GameStatus.Lost, true), (lost.Status, lost.GaveUp));
        Assert.Single(lost.Guesses);
        Assert.Equal(await AnswerId(state.PuzzleId), lost.Answer!["playerId"]!.GetValue<int>());
        // Every clue opens once the round is over, as after a loss.
        Assert.All(lost.Clues!["hints"]!.AsArray(), h => Assert.NotNull(h!["value"]));

        await using var ctx = _world.Db.NewContext();
        var saved = await ctx.UserResults.SingleAsync();
        Assert.Equal((false, 0, true, 1), (saved.Solved, saved.Score, saved.GaveUp, saved.HintsUsed));
        Assert.NotNull(saved.CompletedAt);

        // Asking again is harmless; guessing after is not allowed.
        var again = await GiveUp(state.PuzzleId);
        Assert.Equal(JsonSerializer.Serialize(lost), JsonSerializer.Serialize(again.Result));
        var late = await Guess(state.PuzzleId, await AnswerId(state.PuzzleId));
        Assert.Equal((GameFailure.Conflict, "This puzzle is finished."), (late.Failure, late.Error));
        Assert.True((await Daily()).GaveUp);
    }

    [Fact]
    public async Task Giving_up_before_any_guess_still_counts_as_played_and_lost()
    {
        var state = await Daily(Scouting);
        var lost = (await GiveUp(state.PuzzleId, Scouting)).Result!;
        Assert.Equal((GameStatus.Lost, 0), (lost.Status, lost.Guesses.Count));

        using var engine = _world.NewEngine();
        var stats = (await engine.Service.GetStatsAsync(Me, default)).Single(s => s.Game == Scouting);
        Assert.Equal((1, 0, 0), (stats.Played, stats.Wins, stats.CurrentStreak));
        var archive = Assert.Single((await engine.Service.GetArchiveAsync(Scouting, Me, default)).Result!);
        Assert.Equal(GameStatus.Lost, archive.Status);
        var today = (await engine.Service.GetTodayAsync(Me, default)).Single(t => t.Game == Scouting);
        Assert.Equal(GameStatus.Lost, today.Status);
    }

    [Fact]
    public async Task Giving_up_today_ends_the_streak_but_keeps_the_best()
    {
        var yesterday = await Daily();
        await Guess(yesterday.PuzzleId, await AnswerId(yesterday.PuzzleId));
        _world.Clock.Advance(TimeSpan.FromDays(1));
        var today = await Daily();

        await GiveUp(today.PuzzleId);

        using var engine = _world.NewEngine();
        var stats = (await engine.Service.GetStatsAsync(Me, default)).Single(s => s.Game == Career);
        Assert.Equal((2, 1, 0, 1), (stats.Played, stats.Wins, stats.CurrentStreak, stats.BestStreak));
        var history = await engine.Service.GetHistoryAsync(Me, default);
        Assert.Equal([GameStatus.Lost, GameStatus.Won], history.Select(h => h.Status));
    }

    [Fact]
    public async Task A_finished_round_cannot_be_given_up()
    {
        var state = await Daily();
        await Guess(state.PuzzleId, await AnswerId(state.PuzzleId));

        var outcome = await GiveUp(state.PuzzleId);

        Assert.Equal((GameFailure.Conflict, "This puzzle is finished."), (outcome.Failure, outcome.Error));
        await using var ctx = _world.Db.NewContext();
        Assert.Equal((true, false), ((await ctx.UserResults.SingleAsync()).Solved, (await ctx.UserResults.SingleAsync()).GaveUp));
    }

    [Fact]
    public async Task A_practice_round_can_be_given_up_and_stays_out_of_the_stats()
    {
        using var engine = _world.NewEngine();
        var practice = (await engine.Service.StartPracticeAsync(Career, default)).Result!;

        var lost = (await GiveUp(practice.PuzzleId)).Result!;

        Assert.Equal((GameStatus.Lost, true, true), (lost.Status, lost.GaveUp, lost.Practice));
        Assert.NotNull(lost.Answer);
        Assert.Equal(0, (await engine.Service.GetStatsAsync(Me, default)).Single(s => s.Game == Career).Played);
    }

    [Fact]
    public async Task Tomorrows_puzzle_cannot_be_given_up()
    {
        using var engine = _world.NewEngine();
        var game = engine.Games.Find(Career)!;
        var tomorrow = await engine.Scheduler.GetOrCreateDailyAsync(game, GameWorld.Today.AddDays(1), default);

        var outcome = await GiveUp(tomorrow!.Id);

        Assert.Equal(GameFailure.NotFound, outcome.Failure);
    }

    [Fact]
    public void Give_up_is_offered_where_a_player_can_be_stuck_and_not_where_every_move_tells_them_something()
    {
        IGame[] offer = [new CareerPathGame(null!), new ScoutingReportGame(null!), new BackOfTheCardGame(null!), new TeamPhotoGame(null!), new TrophyRoomGame(null!), new PassItOnGame(null!)];
        IGame[] skip = [new WrongLockerGame(null!), new DraftClassGame(null!), new BornAndRaisedGame(null!), new WhoHadMoreGame(null!), new HomeFieldGame([])];
        Assert.All(offer, g => Assert.True(g.OffersGiveUp, g.Name));
        Assert.All(skip, g => Assert.False(g.OffersGiveUp, g.Name));
    }

    [Fact]
    public async Task A_hint_spends_a_guess_and_opens_the_next_clue()
    {
        var state = await Daily();
        Assert.All(state.Clues!["hints"]!.AsArray(), h => Assert.Null(h!["value"]));
        var receipt = Guid.NewGuid();

        var outcome = await Hint(state.PuzzleId, receipt);

        Assert.True(outcome.Ok, outcome.Error);
        var after = outcome.Result!;
        var hint = Assert.Single(after.Guesses);
        Assert.True(hint.IsHint);
        Assert.Equal((0, "", false), (hint.PlayerId, hint.Name, hint.Correct));
        var first = after.Clues!["hints"]![0]!;
        Assert.Equal(first["label"]!.GetValue<string>(), hint.Feedback!["hint"]!.GetValue<string>());
        Assert.NotNull(first["value"]);
        Assert.Null(after.Clues["hints"]![1]!["value"]);
        Assert.Equal(GameStatus.Playing, after.Status);

        // The same request again saves nothing new.
        var retried = await Hint(state.PuzzleId, receipt);
        Assert.Single(retried.Result!.Guesses);

        // A hint is a guess like any other: the answer after it is a win in two.
        var won = (await Guess(state.PuzzleId, await AnswerId(state.PuzzleId))).Result!;
        Assert.Equal(GameStatus.Won, won.Status);
        await using var ctx = _world.Db.NewContext();
        Assert.Equal(2, (await ctx.UserResults.SingleAsync()).Score);
    }

    [Fact]
    public async Task No_hint_on_the_last_guess_or_once_every_clue_is_open()
    {
        var state = await Daily();
        var clues = state.Clues!["hints"]!.AsArray().Count;
        Assert.True(clues < state.MaxGuesses - 1, "the fixture opens every clue before the last guess");
        for (var i = 0; i < clues; i++)
            Assert.True((await Hint(state.PuzzleId)).Ok);

        var spent = await Hint(state.PuzzleId);

        Assert.Equal((GameFailure.Invalid, "There is no hint left to open."), (spent.Failure, spent.Error));

        // Back of the Card opens a step per guess right up to the last one, so there it is the last guess that stops it.
        var card = await Daily(BackOfTheCardGame.GameSlug);
        for (var i = 0; i < card.MaxGuesses - 1; i++)
            Assert.True((await Hint(card.PuzzleId, game: BackOfTheCardGame.GameSlug)).Ok);
        var last = await Hint(card.PuzzleId, game: BackOfTheCardGame.GameSlug);
        Assert.Equal((GameFailure.Invalid, "There is no hint left to open."), (last.Failure, last.Error));
    }

    [Fact]
    public async Task A_game_without_hints_refuses_one()
    {
        var state = await Daily(Scouting);
        var outcome = await Hint(state.PuzzleId, game: Scouting);
        Assert.Equal((GameFailure.Invalid, "Scouting Report has no hints."), (outcome.Failure, outcome.Error));
        Assert.Empty((await Daily(Scouting)).Guesses);
    }

    [Fact]
    public void Team_photo_hints_give_the_initials_of_the_first_blank_spot_without_any()
    {
        var game = new TeamPhotoGame(null!);
        var secret = new PhotoSecret("2015-GSW",
            [new(1, "Harrison Barnes", null), new(2, "Draymond Green", null), new(3, "Andrew Bogut", null)], []);
        var puzzle = new Puzzle { SecretJson = JsonSerializer.Serialize(secret, new JsonSerializerOptions(JsonSerializerDefaults.Web)) };
        var found = new GuessRecord(1, "Harrison Barnes", null, true, new JsonObject { ["slot"] = 0 });

        var first = game.Hint(puzzle, [found])!;
        Assert.Equal((1, "D. G."), (first["slot"]!.GetValue<int>(), first["initials"]!.GetValue<string>()));

        var second = game.Hint(puzzle, [found, GuessRecord.ForHint(first, null)])!;
        Assert.Equal((2, "A. B."), (second["slot"]!.GetValue<int>(), second["initials"]!.GetValue<string>()));

        Assert.Null(game.Hint(puzzle, [found, GuessRecord.ForHint(first, null), GuessRecord.ForHint(second, null)]));
    }

    [Fact]
    public void Trophy_room_hints_open_team_then_position_then_stat_line()
    {
        var game = new TrophyRoomGame(null!);
        var puzzle = new Puzzle();
        var hints = new List<GuessRecord>();
        foreach (var label in new[] { "Team", "Position", "Stat line" })
        {
            var detail = game.Hint(puzzle, hints)!;
            Assert.Equal(label, detail.GetValue<string>());
            hints.Add(GuessRecord.ForHint(detail, null));
        }
        Assert.Null(game.Hint(puzzle, hints));
    }
}
