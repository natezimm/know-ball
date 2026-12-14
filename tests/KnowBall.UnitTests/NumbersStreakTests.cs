using System.Text.Json;
using KnowBall.Domain;
using KnowBall.Infrastructure.Persistence;
using Microsoft.Extensions.Time.Testing;

namespace KnowBall.UnitTests;

public class NumbersStreakTests
{
    private static int Streak(object view) => JsonSerializer.SerializeToElement(view).GetProperty("dailyStreak").GetInt32();

    private static NumbersPlay Finished(string owner, DateOnly date) =>
        new() { Id = Guid.NewGuid(), Owner = owner, StartKey = date.ToString("yyyy-MM-dd"), Date = date, Position = 5 };

    [Fact]
    public async Task Daily_streak_uses_the_eastern_day_not_utc()
    {
        using var testDb = new TestDb();
        // 22:30 on November 2 in New York is already November 3 in UTC.
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 3, 3, 30, 0, TimeSpan.Zero));
        await using (var db = testDb.NewContext())
        {
            db.NumbersPlays.AddRange(Finished("anon-1", new(2026, 11, 1)), Finished("anon-1", new(2026, 10, 31)));
            await db.SaveChangesAsync();
        }
        await using var context = testDb.NewContext();
        var service = new NumbersPlayService(context, clock);
        // Today (Eastern) is unfinished, so the streak still runs through yesterday.
        Assert.Equal(2, Streak(await service.Daily("anon-1", CancellationToken.None)));

        // Two Eastern days later without playing, the streak is gone.
        clock.Advance(TimeSpan.FromDays(2));
        Assert.Equal(0, Streak(await service.Daily("anon-1", CancellationToken.None)));
    }

    [Fact]
    public async Task Practice_rounds_have_no_daily_streak()
    {
        using var testDb = new TestDb();
        await using var context = testDb.NewContext();
        var service = new NumbersPlayService(context, new FakeTimeProvider(new DateTimeOffset(2026, 11, 2, 17, 0, 0, TimeSpan.Zero)));
        var view = JsonSerializer.SerializeToElement(await service.Start("anon-2",
            new(["nba"], ["awards"], null, null, Guid.NewGuid()), CancellationToken.None));
        Assert.Equal(JsonValueKind.Null, view.GetProperty("dailyStreak").ValueKind);
    }

    private static NumbersPlay Scored(string owner, DateOnly date, int correct)
    {
        var play = Finished(owner, date);
        play.SecretJson = JsonSerializer.Serialize(Enumerable.Range(0, 5).Select(i => new { correctOptionId = "right" }));
        play.AnswersJson = JsonSerializer.Serialize(Enumerable.Range(0, 5).Select(i =>
            new NumbersAnswer($"q{i}", i < correct ? "right" : "wrong", Guid.NewGuid())));
        return play;
    }

    [Fact]
    public async Task Stats_total_scores_and_streaks_over_finished_dailies_only()
    {
        using var testDb = new TestDb();
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 10, 17, 0, 0, TimeSpan.Zero));
        await using (var db = testDb.NewContext())
        {
            var unfinished = Scored("anon-1", new(2026, 11, 10), 2);
            unfinished.Position = 2;
            var practice = Scored("anon-1", new(2026, 11, 1), 5);
            practice.Date = null;
            practice.StartKey = "practice";
            db.NumbersPlays.AddRange(
                // A run of three ending yesterday, after a gap a run of one, and someone else's perfect round.
                Scored("anon-1", new(2026, 11, 9), 5), Scored("anon-1", new(2026, 11, 8), 3), Scored("anon-1", new(2026, 11, 7), 0),
                Scored("anon-1", new(2026, 11, 4), 5), unfinished, practice, Scored("anon-2", new(2026, 11, 9), 5));
            await db.SaveChangesAsync();
        }
        await using var context = testDb.NewContext();

        var stats = await new NumbersPlayService(context, clock).Stats("anon-1", CancellationToken.None);

        Assert.Equal((4, 2, 13, 3, 3), (stats.Played, stats.Perfect, stats.Correct, stats.CurrentStreak, stats.BestStreak));
        Assert.Equal([1, 0, 0, 1, 0, 2], stats.Distribution);
        Assert.Equal([new DateOnly(2026, 11, 9), new(2026, 11, 8), new(2026, 11, 7), new(2026, 11, 4)], stats.Recent.Select(r => r.Date));
        Assert.Equal(5, stats.Recent[0].Correct);
        Assert.Equal(5, context.NumbersPlays.Count(p => p.Owner == "anon-1" && p.Date != null)); // the four, the unfinished one, nothing new

        clock.Advance(TimeSpan.FromDays(2));
        var later = await new NumbersPlayService(context, clock).Stats("anon-1", CancellationToken.None);
        Assert.Equal((0, 3), (later.CurrentStreak, later.BestStreak));
    }

    [Fact]
    public async Task Daily_retention_leaves_stats_alone_and_counts_days_on_the_eastern_calendar()
    {
        using var testDb = new TestDb();
        // 22:30 on November 9 in New York is already November 10 in UTC; the cutoff is October 10 Eastern.
        var clock = new FakeTimeProvider(new DateTimeOffset(2026, 11, 10, 3, 30, 0, TimeSpan.Zero));
        NumbersPlay Unfinished(string owner, DateOnly date, int position = 3) =>
            new() { Id = Guid.NewGuid(), Owner = owner, StartKey = date.ToString("yyyy-MM-dd"), Date = date, Position = position };
        await using (var db = testDb.NewContext())
        {
            db.NumbersPlays.AddRange(
                Scored("anon-1", new(2026, 9, 1), 4), Scored("anon-1", new(2026, 11, 8), 5),
                Unfinished("anon-1", new(2026, 10, 9)), Unfinished("anon-1", new(2026, 10, 10)),
                Unfinished("_daily", new(2026, 9, 2), position: 0));
            await db.SaveChangesAsync();
        }
        await using var context = testDb.NewContext();
        var service = new NumbersPlayService(context, clock);
        var before = await service.Stats("anon-1", CancellationToken.None);

        // The October 9 round and the shared September 2 seed go.
        Assert.Equal(2, await service.PurgeOldDailiesAsync(ct: CancellationToken.None));

        Assert.Equal([new DateOnly(2026, 9, 1), new(2026, 10, 10), new(2026, 11, 8)],
            context.NumbersPlays.Select(p => p.Date!.Value).AsEnumerable().Order());
        var after = await service.Stats("anon-1", CancellationToken.None);
        Assert.Equal((before.Played, before.Correct, before.BestStreak), (after.Played, after.Correct, after.BestStreak));
    }
}
