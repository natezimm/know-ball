using System.Text.Json;
using KnowBall.Domain;
using KnowBall.Infrastructure.Persistence;
using Microsoft.Extensions.Time.Testing;

namespace KnowBall.UnitTests;

public class NumbersArchiveTests
{
    // Noon Eastern on December 20, 2026.
    private static FakeTimeProvider Clock() => new(new DateTimeOffset(2026, 12, 20, 17, 0, 0, TimeSpan.Zero));
    private static readonly DateOnly Today = new(2026, 12, 20);

    private static NumbersPlay Scored(string owner, DateOnly date, int correct, int answered = 5)
    {
        var play = new NumbersPlay { Id = Guid.NewGuid(), Owner = owner, StartKey = date.ToString("yyyy-MM-dd"), Date = date, Position = answered };
        play.SecretJson = JsonSerializer.Serialize(Enumerable.Range(0, 5).Select(i => new { correctOptionId = "right" }));
        play.AnswersJson = JsonSerializer.Serialize(Enumerable.Range(0, answered).Select(i =>
            new NumbersAnswer($"q{i}", i < correct ? "right" : "wrong", Guid.NewGuid())));
        return play;
    }

    private static JsonElement Json(object view) => JsonSerializer.SerializeToElement(view);

    [Fact]
    public async Task Archive_lists_every_day_back_to_the_first_daily_with_how_this_player_did()
    {
        using var testDb = new TestDb();
        await using (var db = testDb.NewContext())
        {
            var started = Scored("anon-1", Today.AddDays(-2), correct: 1, answered: 2);
            started.Position = 2;
            db.NumbersPlays.AddRange(Scored("anon-1", Today.AddDays(-1), 4), started, Scored("anon-2", Today.AddDays(-3), 5));
            await db.SaveChangesAsync();
        }
        await using var context = testDb.NewContext();

        var archive = await new NumbersPlayService(context, Clock()).Archive("anon-1", CancellationToken.None);

        // Newest first, today included, back to November 15, the first daily quiz.
        Assert.Equal(Today, archive[0].Date);
        Assert.Equal(NumbersPlayService.FirstDaily, archive[^1].Date);
        Assert.Equal(Today.DayNumber - NumbersPlayService.FirstDaily.DayNumber + 1, archive.Count);
        Assert.Equal(("new", 0, 0), (archive[0].Status, archive[0].Answered, archive[0].Correct));
        Assert.Equal(("finished", 5, 4), (archive[1].Status, archive[1].Answered, archive[1].Correct));
        Assert.Equal(("playing", 2, 1), (archive[2].Status, archive[2].Answered, archive[2].Correct));
        Assert.Equal("new", archive[3].Status); // someone else's round
        Assert.Equal(3, context.NumbersPlays.Count()); // listing makes no rows
    }

    [Fact]
    public async Task Archive_reaches_back_at_most_120_days()
    {
        using var testDb = new TestDb();
        await using var context = testDb.NewContext();
        var clock = Clock();
        clock.Advance(TimeSpan.FromDays(400));

        var archive = await new NumbersPlayService(context, clock).Archive("anon-1", CancellationToken.None);

        Assert.Equal(NumbersPlayService.ArchiveDays, archive.Count);
    }

    [Fact]
    public async Task A_past_day_opens_the_same_questions_everyone_got_that_day()
    {
        using var testDb = new TestDb();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 12, 17, 17, 0, 0, TimeSpan.Zero));
        await using var context = testDb.NewContext();
        var onTheDay = Json(await new NumbersPlayService(context, clock).Daily("anon-1", CancellationToken.None));

        clock.Advance(TimeSpan.FromDays(3));
        var service = new NumbersPlayService(context, clock);
        var later = Json(await service.Daily("anon-2", CancellationToken.None, Today.AddDays(-3)));

        Assert.Equal("daily", later.GetProperty("mode").GetString());
        Assert.Equal(Today.AddDays(-3).ToString("yyyy-MM-dd"), later.GetProperty("Date").GetString());
        Assert.Equal(onTheDay.GetProperty("current").GetProperty("prompt").GetString(), later.GetProperty("current").GetProperty("prompt").GetString());
        // Opening it again resumes the same round.
        var again = Json(await service.Daily("anon-2", CancellationToken.None, Today.AddDays(-3)));
        Assert.Equal(later.GetProperty("Id").GetGuid(), again.GetProperty("Id").GetGuid());
    }

    [Fact]
    public async Task A_day_with_no_saved_seed_still_opens()
    {
        using var testDb = new TestDb();
        await using var context = testDb.NewContext();

        var view = Json(await new NumbersPlayService(context, Clock()).Daily("anon-1", CancellationToken.None, Today.AddDays(-20)));

        Assert.Equal(Today.AddDays(-20).ToString("yyyy-MM-dd"), view.GetProperty("Date").GetString());
        Assert.Equal(JsonValueKind.Object, view.GetProperty("current").ValueKind);
    }

    [Theory]
    [InlineData(1)]    // tomorrow
    [InlineData(-36)]  // November 14, before the first daily
    public async Task Days_outside_the_archive_are_not_found(int offset)
    {
        using var testDb = new TestDb();
        await using var context = testDb.NewContext();
        var service = new NumbersPlayService(context, Clock());

        var failure = await Assert.ThrowsAsync<NumbersFailure>(() => service.Daily("anon-1", CancellationToken.None, Today.AddDays(offset)));

        Assert.Equal(404, failure.Status);
        Assert.Empty(context.NumbersPlays);
    }

    [Fact]
    public async Task An_archive_round_counts_toward_stats_but_never_a_streak()
    {
        using var testDb = new TestDb();
        await using var context = testDb.NewContext();
        var service = new NumbersPlayService(context, Clock());

        // Yesterday's quiz, played today from the archive, all the way through.
        var view = Json(await service.Daily("anon-1", CancellationToken.None, Today.AddDays(-1)));
        view = await Finish(service, view);

        Assert.True(view.GetProperty("complete").GetBoolean());
        Assert.Equal(0, view.GetProperty("dailyStreak").GetInt32());
        var stats = await service.Stats("anon-1", CancellationToken.None);
        Assert.Equal((1, 0, 0), (stats.Played, stats.CurrentStreak, stats.BestStreak));

        // Today's quiz, played on its day, starts a streak of one; the archive day before it does not join it.
        view = await Finish(service, Json(await service.Daily("anon-1", CancellationToken.None)));
        Assert.Equal(1, view.GetProperty("dailyStreak").GetInt32());
        stats = await service.Stats("anon-1", CancellationToken.None);
        Assert.Equal((2, 1, 1), (stats.Played, stats.CurrentStreak, stats.BestStreak));
    }

    [Fact]
    public async Task Todays_date_from_the_archive_is_todays_quiz()
    {
        using var testDb = new TestDb();
        await using var context = testDb.NewContext();
        var service = new NumbersPlayService(context, Clock());

        var fromArchive = Json(await service.Daily("anon-1", CancellationToken.None, Today));
        var finished = await Finish(service, fromArchive);

        Assert.Equal(fromArchive.GetProperty("Id").GetGuid(), Json(await service.Daily("anon-1", CancellationToken.None)).GetProperty("Id").GetGuid());
        Assert.Equal(1, finished.GetProperty("dailyStreak").GetInt32());
    }

    [Fact]
    public async Task Nightly_cleanup_keeps_an_unfinished_archive_round_while_its_day_is_in_the_archive()
    {
        using var testDb = new TestDb();
        // 200 days after the first daily, so the archive reaches back 120 days and retention 30.
        var clock = new FakeTimeProvider(new DateTimeOffset(2027, 6, 3, 17, 0, 0, TimeSpan.Zero));
        await using var context = testDb.NewContext();
        var service = new NumbersPlayService(context, clock);
        var today = new DateOnly(2027, 6, 3);
        var old = Json(await service.Daily("anon-1", CancellationToken.None, today.AddDays(-100)));
        var first = old.GetProperty("current");
        await service.Move("anon-1", old.GetProperty("Id").GetGuid(), new NumbersMove(first.GetProperty("id").GetString()!,
            first.GetProperty("options")[0].GetProperty("id").GetString(), Guid.NewGuid(), 0), false, CancellationToken.None);
        await using (var db = testDb.NewContext())
        {
            // A round started on its own day and left unfinished, and an archive round whose day has left the archive.
            db.NumbersPlays.Add(new NumbersPlay { Id = Guid.NewGuid(), Owner = "anon-1", StartKey = "a", Date = today.AddDays(-40), Position = 2 });
            db.NumbersPlays.Add(new NumbersPlay { Id = Guid.NewGuid(), Owner = "anon-1", StartKey = "b", Date = today.AddDays(-130), Position = 2, FromArchive = true });
            await db.SaveChangesAsync();
        }

        await service.PurgeOldDailiesAsync(ct: CancellationToken.None);

        // Progress on the archive round survives the night; the other two go, as does the day's shared seed.
        var resumed = Json(await service.Get("anon-1", old.GetProperty("Id").GetGuid(), CancellationToken.None));
        Assert.Equal(1, resumed.GetProperty("answeredCount").GetInt32());
        Assert.Equal([today.AddDays(-100)], context.NumbersPlays.Select(p => p.Date!.Value).AsEnumerable());
    }

    /// <summary>Answers each question with its first option until the round is over.</summary>
    private static async Task<JsonElement> Finish(NumbersPlayService service, JsonElement view, string owner = "anon-1")
    {
        var id = view.GetProperty("Id").GetGuid();
        while (!view.GetProperty("complete").GetBoolean())
        {
            var question = view.GetProperty("current");
            var qid = question.GetProperty("id").GetString()!;
            var option = question.GetProperty("options")[0].GetProperty("id").GetString();
            view = Json(await service.Move(owner, id, new NumbersMove(qid, option, Guid.NewGuid(), view.GetProperty("Revision").GetInt32()), false, CancellationToken.None));
            view = Json(await service.Move(owner, id, new NumbersMove(qid, null, Guid.NewGuid(), view.GetProperty("Revision").GetInt32()), true, CancellationToken.None));
        }
        return view;
    }
}
