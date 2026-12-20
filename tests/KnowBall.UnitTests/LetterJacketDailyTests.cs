using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using KnowBall.Application.Games;
using KnowBall.Application.Games.LetterJacket;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

/// <summary>Letter Jacket's daily on the engine: one word a day, saved progress, free hints, streaks and the archive.</summary>
public class LetterJacketDailyTests : IDisposable
{
    private const string Me = "player-one-1234";
    private const string Slug = LetterJacketDailyGame.GameSlug;

    // A few answers of each length, and dictionary words to miss with.
    private static readonly LetterJacketWordBank Bank = new(
        new Dictionary<string, string> { ["Basketball"] = "dunk hoop", ["Football"] = "blitz punts tackle" },
        ["glitz", "teams", "about", "other", "which", "their", "words", "would", "these", "habit"]);

    private readonly GameWorld _world = new();

    public void Dispose() => _world.Dispose();

    private GameWorld.Engine Engine(int seed = 1)
    {
        var engine = _world.NewEngine(seed);
        var registry = new GameRegistry([new LetterJacketDailyGame(Bank)]);
        var scheduler = new PuzzleScheduler(engine.Db, engine.Calendar, _world.Clock, NullLogger<PuzzleScheduler>.Instance) { Random = new Random(seed) };
        return engine with { Games = registry, Scheduler = scheduler, Service = new GameService(engine.Db, registry, scheduler, engine.Calendar, _world.Clock) };
    }

    private async Task<GameState> Daily(string who = Me)
    {
        using var engine = Engine();
        var outcome = await engine.Service.GetDailyAsync(Slug, who, default);
        Assert.True(outcome.Ok, outcome.Error);
        return outcome.Result!;
    }

    private async Task<GameOutcome<GameState>> Word(int puzzleId, string word, Guid? requestId = null, string who = Me)
    {
        using var engine = Engine();
        return await engine.Service.GuessWordAsync(Slug, puzzleId, word, who, default, requestId ?? Guid.NewGuid());
    }

    private async Task<GameOutcome<GameState>> Hint(int puzzleId, string type, Guid? requestId = null)
    {
        using var engine = Engine();
        return await engine.Service.WordHintAsync(Slug, puzzleId, type, Me, default, requestId ?? Guid.NewGuid());
    }

    private async Task<string> AnswerOf(int puzzleId)
    {
        await using var ctx = _world.Db.NewContext();
        return JsonNode.Parse((await ctx.Puzzles.SingleAsync(p => p.Id == puzzleId)).SecretJson)!["word"]!.GetValue<string>();
    }

    /// <summary>A real word of the answer's length that is not the answer.</summary>
    private static string Miss(string answer) =>
        new[] { "hoop", "dunk", "glitz", "teams", "about", "tackle" }.First(w => w.Length == answer.Length && w != answer);

    [Fact]
    public async Task Daily_is_numbered_shows_only_the_word_length_and_is_the_same_for_everyone()
    {
        var mine = await Daily();
        var theirs = await Daily("player-two-5678");

        Assert.Equal(mine.PuzzleId, theirs.PuzzleId);
        Assert.Equal(1, mine.Number);
        Assert.Equal(GameWorld.Today, mine.Date);
        Assert.Equal(6, mine.MaxGuesses);
        Assert.Null(mine.Answer);
        var answer = await AnswerOf(mine.PuzzleId);
        Assert.Equal(answer.Length, mine.Payload["wordLength"]!.GetValue<int>());
        Assert.DoesNotContain(answer, mine.Payload.ToJsonString());
    }

    [Fact]
    public async Task A_word_is_not_used_again_while_fresh_ones_are_left()
    {
        using var engine = Engine();
        var game = engine.Games.Find(Slug)!;
        Assert.Equal(5, await engine.Scheduler.FillQueueAsync(game, 5, default));
        var words = (await engine.Db.Puzzles.Where(p => p.GameType == GameType.LetterJacket).ToListAsync())
            .Select(p => JsonNode.Parse(p.SecretJson)!["word"]!.GetValue<string>()).ToList();
        Assert.Equal(5, words.Distinct().Count());
    }

    [Fact]
    public async Task Words_are_scored_and_the_right_one_wins_and_reveals_the_word()
    {
        var daily = await Daily();
        var answer = await AnswerOf(daily.PuzzleId);

        var missed = (await Word(daily.PuzzleId, Miss(answer).ToUpperInvariant())).Result!;
        Assert.Equal(GameStatus.Playing, missed.Status);
        var first = Assert.Single(missed.Guesses);
        Assert.Equal(Miss(answer), first.Name);
        Assert.Equal(answer.Length, first.Feedback!["score"]!.AsArray().Count);
        Assert.Null(missed.Answer);

        var won = (await Word(daily.PuzzleId, answer)).Result!;
        Assert.Equal(GameStatus.Won, won.Status);
        Assert.Equal(answer, won.Answer!["word"]!.GetValue<string>());
        Assert.All(won.Guesses[^1].Feedback!["score"]!.AsArray(), s => Assert.Equal("correct", s!.GetValue<string>()));

        await using var ctx = _world.Db.NewContext();
        var result = await ctx.UserResults.SingleAsync();
        Assert.True(result.Solved);
        Assert.Equal(2, result.Score);
    }

    [Theory]
    [InlineData("zzzzzz", "Not in the word list")]
    [InlineData("ab1", "letters only")]
    [InlineData("toolongword", "letters")]
    public async Task A_word_that_is_turned_away_saves_nothing(string word, string error)
    {
        var daily = await Daily();
        var answer = await AnswerOf(daily.PuzzleId);
        // Make the not-a-word case the answer's length, so it is the dictionary that turns it away.
        if (word == "zzzzzz") word = new string('z', answer.Length);

        var outcome = await Word(daily.PuzzleId, word);
        Assert.Equal(GameFailure.Invalid, outcome.Failure);
        Assert.Contains(error, outcome.Error);
        await using var ctx = _world.Db.NewContext();
        Assert.Empty(await ctx.UserResults.ToListAsync());
    }

    [Fact]
    public async Task Six_wrong_words_lose_and_hints_never_use_one_up()
    {
        var daily = await Daily();
        var answer = await AnswerOf(daily.PuzzleId);

        var category = (await Hint(daily.PuzzleId, LetterJacketDailyGame.CategoryHint)).Result!;
        var letter = (await Hint(daily.PuzzleId, LetterJacketDailyGame.LetterHint)).Result!;
        Assert.Equal(GameStatus.Playing, letter.Status);
        var hint = letter.Guesses[^1].Feedback!["hint"]!;
        var position = hint["position"]!.GetValue<int>();
        Assert.Equal(answer[position - 1].ToString(), hint["letter"]!.GetValue<string>());
        Assert.Equal(Bank.CategoryOf(answer), category.Guesses[0].Feedback!["hint"]!["category"]!.GetValue<string>());

        GameState state = letter;
        for (var i = 0; i < 6; i++) state = (await Word(daily.PuzzleId, Miss(answer))).Result!;
        Assert.Equal(GameStatus.Lost, state.Status);
        Assert.Equal(8, state.Guesses.Count);
        Assert.Equal(answer, state.Answer!["word"]!.GetValue<string>());

        await using var ctx = _world.Db.NewContext();
        var result = await ctx.UserResults.SingleAsync();
        Assert.Equal(2, result.HintsUsed);
        Assert.False(result.Solved);
    }

    [Fact]
    public async Task Asking_for_an_open_hint_again_returns_it_without_saving_another()
    {
        var daily = await Daily();
        var first = (await Hint(daily.PuzzleId, LetterJacketDailyGame.LetterHint)).Result!;
        var again = (await Hint(daily.PuzzleId, LetterJacketDailyGame.LetterHint)).Result!;

        Assert.Single(again.Guesses);
        Assert.Equal(first.Guesses[0].Feedback!.ToJsonString(), again.Guesses[0].Feedback!.ToJsonString());
        Assert.Equal(GameFailure.Invalid, (await Hint(daily.PuzzleId, "colour")).Failure);
    }

    [Fact]
    public async Task A_request_id_used_for_one_hint_cannot_open_the_other()
    {
        var daily = await Daily();
        var id = Guid.NewGuid();
        Assert.True((await Hint(daily.PuzzleId, LetterJacketDailyGame.CategoryHint, id)).Ok);

        Assert.True((await Hint(daily.PuzzleId, LetterJacketDailyGame.CategoryHint, id)).Ok);
        var reused = await Hint(daily.PuzzleId, LetterJacketDailyGame.LetterHint, id);
        Assert.Equal(GameFailure.Conflict, reused.Failure);
    }

    [Fact]
    public async Task A_retried_word_with_the_same_request_id_is_saved_once()
    {
        var daily = await Daily();
        var answer = await AnswerOf(daily.PuzzleId);
        var id = Guid.NewGuid();

        await Word(daily.PuzzleId, Miss(answer), id);
        var retried = await Word(daily.PuzzleId, Miss(answer), id);
        Assert.True(retried.Ok);
        Assert.Single(retried.Result!.Guesses);

        var other = await Word(daily.PuzzleId, answer, id);
        Assert.Equal(GameFailure.Conflict, other.Failure);
    }

    [Fact]
    public async Task Wins_build_a_streak_and_show_on_today_and_in_the_archive()
    {
        var day1 = await Daily();
        await Word(day1.PuzzleId, await AnswerOf(day1.PuzzleId));
        _world.Clock.Advance(TimeSpan.FromDays(1));
        var day2 = await Daily();
        Assert.Equal(2, day2.Number);
        await Word(day2.PuzzleId, Miss(await AnswerOf(day2.PuzzleId)));
        await Word(day2.PuzzleId, await AnswerOf(day2.PuzzleId));

        using var engine = Engine();
        var stats = Assert.Single(await engine.Service.GetStatsAsync(Me, default));
        Assert.Equal(Slug, stats.Game);
        Assert.Equal((2, 2, 2, 2), (stats.Played, stats.Wins, stats.CurrentStreak, stats.BestStreak));
        Assert.Equal([1, 1, 0, 0, 0, 0], stats.Distribution);

        var today = Assert.Single(await engine.Service.GetTodayAsync(Me, default));
        Assert.Equal((Slug, GameStatus.Won, 2), (today.Game, today.Status, today.Guesses));

        var archive = (await engine.Service.GetArchiveAsync(Slug, Me, default)).Result!;
        Assert.Equal([2, 1], archive.Select(a => a.Number!.Value));
        Assert.All(archive, a => Assert.Equal(GameStatus.Won, a.Status));
    }

    [Fact]
    public async Task Giving_up_is_a_loss_that_shows_the_word()
    {
        var daily = await Daily();
        using var engine = Engine();
        var gaveUp = (await engine.Service.GiveUpAsync(Slug, daily.PuzzleId, Me, default)).Result!;
        Assert.Equal(GameStatus.Lost, gaveUp.Status);
        Assert.True(gaveUp.GaveUp);
        Assert.Equal(await AnswerOf(daily.PuzzleId), gaveUp.Answer!["word"]!.GetValue<string>());
    }

    [Fact]
    public async Task Player_guesses_are_refused_and_tomorrows_word_cannot_be_played_early()
    {
        var daily = await Daily();
        using var engine = Engine();
        Assert.Equal(GameFailure.Invalid, (await engine.Service.GuessAsync(Slug, daily.PuzzleId, 1, Me, default)).Failure);

        var game = engine.Games.Find(Slug)!;
        var tomorrow = await engine.Scheduler.GetOrCreateDailyAsync(game, GameWorld.Today.AddDays(1), default);
        Assert.Equal(GameFailure.NotFound, (await Word(tomorrow!.Id, "dunk")).Failure);
    }
}
