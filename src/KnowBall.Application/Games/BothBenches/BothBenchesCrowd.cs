using System.Collections.Concurrent;
using System.Globalization;
using Microsoft.EntityFrameworkCore;
using KnowBall.Domain;

namespace KnowBall.Application.Games.BothBenches;

/// <summary>A player named for a square, and how many other finished grids named him there.</summary>
public sealed record CrowdPick(int PlayerId, string Name, string? HeadshotUrl, int Count);

/// <param name="Filled">Other finished grids that filled the square.</param>
/// <param name="Mine">This player's name for the square; null when they left it empty.</param>
/// <param name="Percent">The share of other finished grids that named <paramref name="Mine"/> there, 0 to 100.</param>
/// <param name="Popular">The names the most other finished grids put in the square, most first.</param>
public sealed record CrowdSquare(int Square, int Filled, CrowdPick? Mine, int Percent, IReadOnlyList<CrowdPick> Popular);

/// <param name="Plays">Finished grids other than this player's. With none there is nobody to compare with, so every share and the score are 0.</param>
/// <param name="DeepCuts">
/// For each square this player filled, 100 less the share of other grids that named the same player there, summed: 900 is
/// nine names nobody else thought of, and a low score means the obvious picks.
/// </param>
public sealed record GridCrowd(int Plays, int DeepCuts, IReadOnlyList<CrowdSquare> Squares);

/// <summary>Every finished grid of one puzzle added up, the asking player's own included.</summary>
/// <param name="ResultIds">The results counted, so a player's own grid can be told apart and taken out.</param>
/// <param name="Squares">For each square, the players named there and how often.</param>
internal sealed record CrowdTotals(IReadOnlySet<int> ResultIds, IReadOnlyList<IReadOnlyDictionary<int, CrowdPick>> Squares);

/// <summary>
/// Keeps the totals of a grid many people have finished for a minute, so each look at the results does not read every
/// grid again. A small crowd is quick to read and is always read fresh, so a friend's grid counts at once.
/// </summary>
public sealed class CrowdTotalsCache(TimeProvider clock)
{
    /// <summary>A crowd of at least this many finished grids is kept.</summary>
    internal const int KeptFrom = 100;
    internal static readonly TimeSpan KeptFor = TimeSpan.FromMinutes(1);

    private readonly ConcurrentDictionary<int, Entry> _puzzles = new();

    internal async Task<CrowdTotals> GetAsync(int puzzleId, Func<CancellationToken, Task<CrowdTotals>> read, CancellationToken ct)
    {
        if (!_puzzles.TryGetValue(puzzleId, out var entry))
        {
            // Old puzzles are looked at now and then; drop the ones nobody has asked about for a while, but not one being read.
            foreach (var (id, old) in _puzzles)
                if (!IsFresh(old.Kept) && old.Gate.CurrentCount > 0) _puzzles.TryRemove(id, out _);
            entry = _puzzles.GetOrAdd(puzzleId, _ => new Entry());
        }
        if (entry.Kept is { } kept && IsFresh(kept)) return kept.Totals;

        // One reader at a time for each puzzle; the rest use what it read.
        await entry.Gate.WaitAsync(ct);
        try
        {
            if (entry.Kept is { } just && IsFresh(just)) return just.Totals;
            var started = clock.GetTimestamp();
            var totals = await read(ct);
            entry.Kept = totals.ResultIds.Count >= KeptFrom ? new Reading(totals, started) : null;
            return totals;
        }
        finally
        {
            entry.Gate.Release();
        }
    }

    private bool IsFresh(Reading? reading) => reading is not null && clock.GetElapsedTime(reading.ReadAt) < KeptFor;

    private sealed record Reading(CrowdTotals Totals, long ReadAt);

    private sealed class Entry
    {
        public readonly SemaphoreSlim Gate = new(1, 1);
        public volatile Reading? Kept;
    }
}

/// <summary>
/// What everyone else put in a Both Benches grid, read from the finished results, so a player sees how rare their picks
/// were. Sent only to a player who has finished that grid, since the names would give the squares away.
/// </summary>
/// <param name="totals">Keeps a big crowd's totals between requests; without one, every call reads them.</param>
public sealed class BothBenchesCrowd(ITriviaDb db, CrowdTotalsCache? totals = null)
{
    /// <summary>The popular names listed per square.</summary>
    public const int Listed = 3;

    public async Task<GameOutcome<GridCrowd>> GetAsync(int puzzleId, string userKey, CancellationToken ct)
    {
        if (!await db.Puzzles.AnyAsync(p => p.Id == puzzleId && p.GameType == GameType.BothBenches, ct))
            return GameOutcome<GridCrowd>.NotFound("Puzzle not found.");
        var mine = await db.UserResults.AsNoTracking().FirstOrDefaultAsync(r => r.PuzzleId == puzzleId && r.UserKey == userKey, ct);
        if (mine?.CompletedAt is null) return GameOutcome<GridCrowd>.Conflict("Finish the grid to see what everyone else named.");

        var everyone = totals is null ? await ReadAsync(puzzleId, ct) : await totals.GetAsync(puzzleId, c => ReadAsync(puzzleId, c), ct);
        return GameOutcome<GridCrowd>.Success(Compare(everyone, mine.Id, GameJson.Read<List<GuessRecord>>(mine.GuessesJson)));
    }

    /// <summary>Counts the right names in every finished grid, square by square.</summary>
    private async Task<CrowdTotals> ReadAsync(int puzzleId, CancellationToken ct)
    {
        var results = new HashSet<int>();
        var squares = Enumerable.Range(0, BothBenchesGame.Squares).Select(_ => new Dictionary<int, CrowdPick>()).ToList();
        var finished = db.UserResults.AsNoTracking()
            .Where(r => r.PuzzleId == puzzleId && r.CompletedAt != null)
            .Select(r => new { r.Id, r.GuessesJson })
            .AsAsyncEnumerable();
        // One at a time, so a big crowd's guesses are never all in memory.
        await foreach (var result in finished.WithCancellation(ct))
        {
            results.Add(result.Id);
            foreach (var guess in GameJson.Read<List<GuessRecord>>(result.GuessesJson))
            {
                if (!guess.Correct || !int.TryParse(guess.Place, NumberStyles.None, CultureInfo.InvariantCulture, out var square) || square >= squares.Count) continue;
                squares[square][guess.PlayerId] = squares[square].TryGetValue(guess.PlayerId, out var pick)
                    ? pick with { Count = pick.Count + 1 }
                    : new CrowdPick(guess.PlayerId, guess.Name, guess.HeadshotUrl, 1);
            }
        }
        return new CrowdTotals(results, squares);
    }

    /// <summary>
    /// Scores <paramref name="mine"/> against everyone else. Totals kept from before this player finished do not hold their
    /// grid; when they do, it is taken out first.
    /// </summary>
    private static GridCrowd Compare(CrowdTotals everyone, int myResultId, IReadOnlyList<GuessRecord> mine)
    {
        var counted = everyone.ResultIds.Contains(myResultId);
        var plays = everyone.ResultIds.Count - (counted ? 1 : 0);
        var squares = new List<CrowdSquare>();
        var deepCuts = 0;
        for (var square = 0; square < BothBenchesGame.Squares; square++)
        {
            var cell = square.ToString(CultureInfo.InvariantCulture);
            var my = mine.FirstOrDefault(x => x.Correct && x.Place == cell);
            var picks = everyone.Squares[square].Values
                .Select(p => counted && p.PlayerId == my?.PlayerId ? p with { Count = p.Count - 1 } : p)
                .Where(p => p.Count > 0)
                .OrderByDescending(p => p.Count).ThenBy(p => p.Name, StringComparer.Ordinal)
                .ToList();
            var myPick = my is null ? null : picks.FirstOrDefault(p => p.PlayerId == my.PlayerId) ?? new CrowdPick(my.PlayerId, my.Name, my.HeadshotUrl, 0);
            var percent = myPick is null || plays == 0 ? 0 : (int)Math.Round(100.0 * myPick.Count / plays);
            if (myPick is not null && plays > 0) deepCuts += 100 - percent;
            squares.Add(new CrowdSquare(square, picks.Sum(p => p.Count), myPick, percent, picks.Take(Listed).ToList()));
        }
        return new GridCrowd(plays, deepCuts, squares);
    }
}
