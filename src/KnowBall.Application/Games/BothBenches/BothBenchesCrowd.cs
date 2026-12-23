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

/// <summary>
/// What everyone else put in a Both Benches grid, read from the finished results, so a player sees how rare their picks
/// were. Sent only to a player who has finished that grid, since the names would give the squares away.
/// </summary>
public sealed class BothBenchesCrowd(ITriviaDb db)
{
    /// <summary>The popular names listed per square.</summary>
    public const int Listed = 3;

    public async Task<GameOutcome<GridCrowd>> GetAsync(int puzzleId, string userKey, CancellationToken ct)
    {
        var puzzle = await db.Puzzles.AsNoTracking().FirstOrDefaultAsync(p => p.Id == puzzleId && p.GameType == GameType.BothBenches, ct);
        if (puzzle is null) return GameOutcome<GridCrowd>.NotFound("Puzzle not found.");
        var mine = await db.UserResults.AsNoTracking().FirstOrDefaultAsync(r => r.PuzzleId == puzzleId && r.UserKey == userKey, ct);
        if (mine?.CompletedAt is null) return GameOutcome<GridCrowd>.Conflict("Finish the grid to see what everyone else named.");

        var others = await db.UserResults.AsNoTracking()
            .Where(r => r.PuzzleId == puzzleId && r.CompletedAt != null && r.UserKey != userKey)
            .Select(r => r.GuessesJson)
            .ToListAsync(ct);
        return GameOutcome<GridCrowd>.Success(Tally(others.Select(GameJson.Read<List<GuessRecord>>).ToList(), GameJson.Read<List<GuessRecord>>(mine.GuessesJson)));
    }

    /// <summary>Counts the other finished grids' right names, square by square, and scores <paramref name="mine"/> against them.</summary>
    internal static GridCrowd Tally(IReadOnlyList<List<GuessRecord>> others, IReadOnlyList<GuessRecord> mine)
    {
        var squares = new List<CrowdSquare>();
        var deepCuts = 0;
        for (var square = 0; square < BothBenchesGame.Squares; square++)
        {
            var cell = square.ToString(System.Globalization.CultureInfo.InvariantCulture);
            var named = others.SelectMany(g => g.Where(x => x.Correct && x.Place == cell)).ToList();
            var picks = named.GroupBy(x => x.PlayerId)
                .Select(g => new CrowdPick(g.Key, g.First().Name, g.First().HeadshotUrl, g.Count()))
                .OrderByDescending(p => p.Count).ThenBy(p => p.Name, StringComparer.Ordinal)
                .ToList();
            var my = mine.FirstOrDefault(x => x.Correct && x.Place == cell);
            var myPick = my is null ? null : picks.FirstOrDefault(p => p.PlayerId == my.PlayerId) ?? new CrowdPick(my.PlayerId, my.Name, my.HeadshotUrl, 0);
            var percent = myPick is null || others.Count == 0 ? 0 : (int)Math.Round(100.0 * myPick.Count / others.Count);
            if (myPick is not null && others.Count > 0) deepCuts += 100 - percent;
            squares.Add(new CrowdSquare(square, named.Count, myPick, percent, picks.Take(Listed).ToList()));
        }
        return new GridCrowd(others.Count, deepCuts, squares);
    }
}
