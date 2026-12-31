using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using KnowBall.Domain;

namespace KnowBall.Application.Games;

/// <summary>
/// Puts puzzles on the calendar. Generated games get a new puzzle for any day that lacks one;
/// hand-made games replay an old puzzle when their queue runs dry rather than show nothing.
/// </summary>
public sealed class PuzzleScheduler(ITriviaDb db, PuzzleCalendar calendar, TimeProvider clock, ILogger<PuzzleScheduler> logger)
{
    /// <summary>A player is not the answer to the same game twice within this many days.</summary>
    public const int NoRepeatDays = 120;
    /// <summary>How many of the latest practice rounds a new practice round steers clear of, for a game that reads secrets.</summary>
    public const int RecentPracticeRounds = 30;
    public const string DefaultLeague = LeagueCodes.Nba;

    /// <summary>Overridable so tests can make generation repeatable.</summary>
    public Random Random { get; init; } = Random.Shared;

    /// <summary>The puzzle for <paramref name="date"/>, made now if the calendar has none. Null if none can be made.</summary>
    public async Task<Puzzle?> GetOrCreateDailyAsync(IGame game, DateOnly date, CancellationToken ct, string leagueCode = DefaultLeague)
    {
        var league = await db.Leagues.FirstOrDefaultAsync(l => l.Code == leagueCode, ct);
        if (league is null) return null;

        var existing = await FindAsync(game, league.Id, date, ct);
        if (existing is not null) return existing;

        var puzzle = game.IsGenerated
            ? await GenerateAsync(game, league, date, await RecentAsync(game, league.Id, date, ct), ct)
            : await ReplayAsync(game, league, date, ct);
        if (puzzle is null) return null;

        puzzle.Number = await NumberForAsync(game, league.Id, date, ct);
        db.Puzzles.Add(puzzle);
        try
        {
            await db.SaveChangesAsync(ct);
            return puzzle;
        }
        catch (DbUpdateException)
        {
            // Another request made today's puzzle at the same moment; use theirs.
            db.ClearTracked();
            return await FindAsync(game, league.Id, date, ct);
        }
    }

    /// <summary>Makes sure a generated game has a puzzle for each of the next <paramref name="days"/> days. Returns how many were made.</summary>
    public async Task<int> FillQueueAsync(IGame game, int days, CancellationToken ct, string leagueCode = DefaultLeague)
    {
        if (!game.IsGenerated || days <= 0) return 0;
        try
        {
            return await FillAsync(game, days, leagueCode, ct);
        }
        catch (DbUpdateException)
        {
            // The site made one of these days at the same moment, which undoes the whole save. Once more, around it.
            db.ClearTracked();
            return await FillAsync(game, days, leagueCode, ct);
        }
    }

    private async Task<int> FillAsync(IGame game, int days, string leagueCode, CancellationToken ct)
    {
        var league = await db.Leagues.FirstOrDefaultAsync(l => l.Code == leagueCode, ct);
        if (league is null) return 0;

        var today = calendar.Today;
        var last = today.AddDays(days - 1);
        var taken = (await db.Puzzles
                .Where(p => p.GameType == game.Type && p.LeagueId == league.Id && p.Date >= today && p.Date <= last)
                .Select(p => p.Date)
                .ToListAsync(ct))
            .ToHashSet();

        var recent = await RecentAsync(game, league.Id, today, ct, spanDays: NoRepeatDays + days);
        var first = await FirstDateAsync(game, league.Id, ct);

        var made = 0;
        for (var date = today; date <= last; date = date.AddDays(1))
        {
            if (taken.Contains(date)) continue;

            var puzzle = await GenerateAsync(game, league, date, recent, ct);
            if (puzzle is null)
            {
                logger.LogWarning("{Game} has no eligible players; its queue was not filled", game.Name);
                break;
            }

            first ??= date;
            puzzle.Number = date.DayNumber - first.Value.DayNumber + 1;
            db.Puzzles.Add(puzzle);
            if (puzzle.AnswerPlayerId is { } answer) recent.Answers.Add(answer);
            recent.Secrets?.Add(puzzle.SecretJson);
            made++;
        }

        if (made > 0) await db.SaveChangesAsync(ct);
        return made;
    }

    /// <summary>A one-off round that is not on the calendar and not counted in stats.</summary>
    public async Task<Puzzle?> CreatePracticeAsync(IGame game, CancellationToken ct, string leagueCode = DefaultLeague)
    {
        if (!game.IsGenerated) return null;
        var league = await db.Leagues.FirstOrDefaultAsync(l => l.Code == leagueCode, ct);
        if (league is null) return null;

        // Steering clear of recent and queued answers also keeps practice from spoiling a coming daily.
        var today = calendar.Today;
        var recent = await RecentAsync(game, league.Id, today, ct);
        if (recent.Secrets is not null)
        {
            // Practice rounds have no date, so the window above misses them: add the latest ones, newest last, so
            // someone playing round after round keeps meeting new answers.
            var practiceSecrets = await db.Puzzles
                .Where(p => p.GameType == game.Type && p.LeagueId == league.Id && p.Status == PuzzleStatus.Practice)
                .OrderByDescending(p => p.Id)
                .Take(RecentPracticeRounds)
                .Select(p => p.SecretJson)
                .ToListAsync(ct);
            practiceSecrets.Reverse();
            recent = recent with { Secrets = [.. recent.Secrets, .. practiceSecrets] };
        }
        var puzzle = await GenerateAsync(game, league, today, recent, ct, practice: true);
        if (puzzle is null) return null;

        puzzle.Status = PuzzleStatus.Practice;
        puzzle.Date = null;
        db.Puzzles.Add(puzzle);
        await db.SaveChangesAsync(ct);
        return puzzle;
    }

    /// <summary>Removes practice rounds older than <paramref name="age"/>, with the progress saved against them.</summary>
    public async Task<int> PurgePracticeAsync(TimeSpan age, CancellationToken ct)
    {
        var cutoff = clock.GetUtcNow() - age;
        // The database removes the saved progress with them (a cascading foreign key), so nothing is read first.
        return await db.Puzzles.Where(p => p.Status == PuzzleStatus.Practice && p.CreatedAt < cutoff).ExecuteDeleteAsync(ct);
    }

    /// <summary>"#142": days since the game's first puzzle, counting from one.</summary>
    public async Task<int> NumberForAsync(IGame game, int leagueId, DateOnly date, CancellationToken ct)
    {
        var first = await FirstDateAsync(game, leagueId, ct);
        return first is null ? 1 : Math.Max(1, date.DayNumber - first.Value.DayNumber + 1);
    }

    private Task<Puzzle?> FindAsync(IGame game, int leagueId, DateOnly date, CancellationToken ct) =>
        db.Puzzles.Include(p => p.League).FirstOrDefaultAsync(
            p => p.GameType == game.Type && p.LeagueId == leagueId && p.Date == date && p.Status == PuzzleStatus.Scheduled, ct);

    private async Task<DateOnly?> FirstDateAsync(IGame game, int leagueId, CancellationToken ct) =>
        await db.Puzzles
            .Where(p => p.GameType == game.Type && p.LeagueId == leagueId && p.Status == PuzzleStatus.Scheduled && p.Date != null)
            .MinAsync(p => p.Date, ct);

    /// <summary>
    /// Answers of this game's puzzles from <see cref="NoRepeatDays"/> before the date to <paramref name="spanDays"/>
    /// after it, and their secrets oldest first for a game that <see cref="IGame.ReadsRecentSecrets">reads them</see>.
    /// </summary>
    private async Task<Recent> RecentAsync(IGame game, int leagueId, DateOnly date, CancellationToken ct, int spanDays = NoRepeatDays)
    {
        var from = date.AddDays(-NoRepeatDays);
        var to = date.AddDays(spanDays);
        var window = db.Puzzles
            .Where(p => p.GameType == game.Type && p.LeagueId == leagueId && p.Date >= from && p.Date <= to)
            .OrderBy(p => p.Date);
        if (!game.ReadsRecentSecrets)
        {
            var answers = await window.Where(p => p.AnswerPlayerId != null).Select(p => p.AnswerPlayerId!.Value).ToListAsync(ct);
            return new Recent(answers.ToHashSet(), null);
        }

        var rows = await window.Select(p => new { p.AnswerPlayerId, p.SecretJson }).ToListAsync(ct);
        return new Recent(
            rows.Where(r => r.AnswerPlayerId != null).Select(r => r.AnswerPlayerId!.Value).ToHashSet(),
            rows.Select(r => r.SecretJson).ToList());
    }

    private sealed record Recent(HashSet<int> Answers, List<string>? Secrets);

    private async Task<Puzzle?> GenerateAsync(IGame game, League league, DateOnly date, Recent recent, CancellationToken ct, bool practice = false)
    {
        var generated = await game.GenerateAsync(new GenerationContext(league, date, recent.Answers, Random, recent.Secrets, practice), ct);
        if (generated is null) return null;

        return new Puzzle
        {
            GameType = game.Type,
            Status = PuzzleStatus.Scheduled,
            Date = date,
            LeagueId = league.Id,
            League = league,
            Difficulty = generated.Difficulty,
            PayloadJson = generated.PayloadJson,
            SecretJson = generated.SecretJson,
            AnswerPlayerId = generated.AnswerPlayerId,
            CreatedAt = clock.GetUtcNow(),
        };
    }

    /// <summary>A copy of the hand-made puzzle that has gone longest without being shown.</summary>
    private async Task<Puzzle?> ReplayAsync(IGame game, League league, DateOnly date, CancellationToken ct)
    {
        var past = await db.Puzzles.AsNoTracking()
            .Where(p => p.GameType == game.Type && p.LeagueId == league.Id && p.Status == PuzzleStatus.Scheduled && p.Date < date)
            .ToListAsync(ct);
        if (past.Count == 0) return null;

        var stalest = past
            .GroupBy(p => p.SecretJson)
            .OrderBy(g => g.Max(p => p.Date))
            .First()
            .OrderBy(p => p.Date)
            .First();

        return new Puzzle
        {
            GameType = game.Type,
            Status = PuzzleStatus.Scheduled,
            Date = date,
            LeagueId = league.Id,
            League = league,
            Difficulty = stalest.Difficulty,
            PayloadJson = stalest.PayloadJson,
            SecretJson = stalest.SecretJson,
            AnswerPlayerId = stalest.AnswerPlayerId,
            CreatedAt = clock.GetUtcNow(),
        };
    }
}
