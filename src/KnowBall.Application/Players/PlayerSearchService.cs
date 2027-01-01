using Microsoft.EntityFrameworkCore;
using KnowBall.Application.Text;
using KnowBall.Application.Games;
using KnowBall.Application.Games.ScoutingReport;
using KnowBall.Domain;

namespace KnowBall.Application.Players;

/// <param name="Years">First and last calendar years of the career, "1996–2016", or one year for a one-season NFL or MLB career; open-ended while still playing.</param>
public sealed record PlayerSearchResult(
    int Id,
    string FullName,
    string? Position,
    string? TeamAbbreviation,
    string? TeamName,
    string? HeadshotUrl,
    bool IsActive = true,
    string? Years = null);

/// <summary>Autocomplete for every guess box on the site.</summary>
public sealed class PlayerSearchService(ITriviaDb db, TimeProvider? clock = null)
{
    public const int MinQueryLength = 2;
    public const int MaxLimit = 25;

    public async Task<IReadOnlyList<PlayerSearchResult>> SearchAsync(
        string? query,
        string leagueCode = "nba",
        int limit = 10,
        bool includeInactive = false,
        CancellationToken cancellationToken = default, int? puzzleId = null)
    {
        var term = NameNormalizer.Normalize(query);
        if (term.Length < MinQueryLength) return [];

        limit = Math.Clamp(limit, 1, MaxLimit);
        leagueCode = leagueCode.ToLowerInvariant();

        ScoutingSecret? snapshot = null;
        if (puzzleId is { } id)
        {
            var today = new PuzzleCalendar(clock ?? TimeProvider.System).Today;
            var puzzle = await db.Puzzles.AsNoTracking().FirstOrDefaultAsync(p => p.Id == id, cancellationToken);
            if (puzzle is null || (puzzle.Status != PuzzleStatus.Practice &&
                (puzzle.Status != PuzzleStatus.Scheduled || puzzle.Date == null || puzzle.Date > today))) return [];
            if (puzzle.GameType == GameType.ScoutingReport)
            {
                snapshot = GameJson.Read<ScoutingSecret>(puzzle.SecretJson);
                includeInactive = true; // Include saved-roster players even after retirement.
            }
        }
        // NormalizedName is already lower-case and accent-free, so a plain Contains/StartsWith
        // translates to LIKE on both Postgres and SQLite and uses the same rules everywhere.
        var wordStart = " " + term;
        var candidates = db.Players
            .AsNoTracking()
            .Where(p => p.League!.Code == leagueCode)
            .Where(p => includeInactive || p.IsActive)
            .Where(p => p.NormalizedName.StartsWith(term) || p.NormalizedName.Contains(wordStart));

        if (snapshot?.Roster is { } roster)
        {
            var ids = roster.Keys.ToArray();
            candidates = candidates.Where(p => ids.Contains(p.Id));
        }
        var rows = await candidates
            // A whole surname comes first ("brown" before "Browning"), then whoever is best known: most people type a
            // surname, so a first name gets no head start ("will" still offers Willie Mays).
            .OrderByDescending(p => p.NormalizedName == term
                || p.NormalizedName.EndsWith(wordStart) || p.NormalizedName.Contains(wordStart + " "))
            .ThenByDescending(p => p.Popularity)
            .ThenBy(p => p.FullName)
            .Take(limit)
            .Select(p => new
            {
                p.Id,
                p.FullName,
                p.Position,
                TeamAbbreviation = p.CurrentTeam != null ? p.CurrentTeam.Abbreviation : null,
                TeamName = p.CurrentTeam != null ? p.CurrentTeam.City + " " + p.CurrentTeam.Name : null,
                p.HeadshotUrl,
                p.IsActive,
                p.FromYear,
                p.ToYear,
            })
            .ToListAsync(cancellationToken);

        return rows
            .Select(p => new PlayerSearchResult(
                p.Id, p.FullName, p.Position, p.TeamAbbreviation, p.TeamName, p.HeadshotUrl, p.IsActive,
                CareerYears(p.FromYear, p.ToYear, p.IsActive, leagueCode)))
            .Select(p => snapshot?.Roster is { } saved && saved.TryGetValue(p.Id, out var profile)
                ? p with { Position = profile.Position, TeamAbbreviation = profile.Team, TeamName = profile.TeamName }
                : p)
            .ToList();
    }

    /// <summary>
    /// Seasons are stored by start year; an NBA or NHL career that ended with the 2015-16 season ended in 2016, and an
    /// NFL or MLB one that ended with the 2015 season ended in 2015. One still going reads "2018–now", as it does on every
    /// page (<c>untilNow</c> in the web app).
    /// </summary>
    internal static string? CareerYears(int? from, int? to, bool isActive, string leagueCode)
    {
        if (from is null) return null;
        if (isActive || to is null) return $"{from}–now";
        var last = LeagueCodes.SeasonEndsNextYear(leagueCode) ? to + 1 : to;
        return last == from ? $"{from}" : $"{from}–{last}";
    }
}
