using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;

namespace KnowBall.Application.Games;

/// <summary>
/// A puzzle's payload is frozen when it is queued, team logos and all, so a team that gains a logo later (an old name
/// given its franchise's) would still show a lettered badge for the month of dailies already queued. This fills in
/// the missing logo of each team in a daily puzzle's payload from the team as it is now. It only adds a logo where
/// there was none, matching the team by abbreviation and full name, and never touches the answer.
/// </summary>
public sealed class PuzzleLogoFiller(ITriviaDb db)
{
    /// <returns>How many puzzles changed.</returns>
    public async Task<int> FillAsync(CancellationToken ct)
    {
        var logos = (await db.Teams.AsNoTracking()
                .Where(t => t.LogoUrl != null)
                .Select(t => new { t.LeagueId, t.Abbreviation, t.City, t.Name, t.LogoUrl })
                .ToListAsync(ct))
            .GroupBy(t => (t.LeagueId, t.Abbreviation, FullName: $"{t.City} {t.Name}".Trim()))
            // Two teams under one name and abbreviation would make the match a guess; leave those alone.
            .Where(g => g.Select(t => t.LogoUrl).Distinct().Count() == 1)
            .ToDictionary(g => g.Key, g => g.First().LogoUrl!);
        if (logos.Count == 0) return 0;

        var puzzles = await db.Puzzles
            .Where(p => p.Date != null && p.PayloadJson.Contains("\"abbreviation\""))
            .ToListAsync(ct);

        var changed = 0;
        foreach (var puzzle in puzzles)
        {
            if (JsonNode.Parse(puzzle.PayloadJson) is not { } payload) continue;
            if (!Fill(payload, puzzle.LeagueId, logos)) continue;
            puzzle.PayloadJson = payload.ToJsonString(GameJson.Options);
            changed++;
        }

        if (changed > 0) await db.SaveChangesAsync(ct);
        return changed;
    }

    /// <summary>Gives every team object under <paramref name="node"/> that has no logo the one its team has now.</summary>
    internal static bool Fill(JsonNode? node, int leagueId, IReadOnlyDictionary<(int, string, string), string> logos)
    {
        var changed = false;
        switch (node)
        {
            case JsonArray array:
                foreach (var item in array) changed |= Fill(item, leagueId, logos);
                break;
            case JsonObject obj:
                if (Str(obj, "abbreviation") is { } abbreviation && obj["logoUrl"] is null
                    && FullName(obj) is { } name && logos.TryGetValue((leagueId, abbreviation, name), out var logo))
                {
                    obj["logoUrl"] = logo;
                    changed = true;
                }
                foreach (var (_, child) in obj.ToList()) changed |= Fill(child, leagueId, logos);
                break;
        }
        return changed;
    }

    /// <summary>
    /// A team object names its team in one of three ways: <c>team</c> holds the full name (Career Path, Pass It On),
    /// <c>city</c> and <c>name</c> hold its parts (Team Photo, Trophy Room), or <c>name</c> alone is full (Draft Class).
    /// </summary>
    private static string? FullName(JsonObject obj) =>
        Str(obj, "team") ?? (Str(obj, "city") is { } city ? $"{city} {Str(obj, "name")}".Trim() : Str(obj, "name"));

    private static string? Str(JsonObject obj, string key) =>
        obj[key] is JsonValue value && value.TryGetValue<string>(out var s) ? s : null;
}
