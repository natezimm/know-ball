using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;

namespace KnowBall.Application.Games;

/// <summary>
/// A puzzle's payload is frozen when it is queued, team logos and all, so a team that gains a logo later (an old name
/// given its franchise's) would still show a lettered badge for the month of dailies already queued. This fills in
/// the missing logo of each team in a daily puzzle from the team as it is now: in the payload, and in the secret, where
/// hints shown later keep their teams (Trophy Room's winners). It only adds a logo where there was none, matching the
/// team by abbreviation and full name, so nothing else in the puzzle, the answer included, changes.
/// </summary>
public sealed class PuzzleLogoFiller(ITriviaDb db)
{
    /// <summary>Puzzles read at a time. Every daily ever made is looked at each night, so holding them all would need more memory every month.</summary>
    public const int BatchSize = 200;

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

        // Postgres keeps the JSON as jsonb, which a text search in SQL cannot read, so the dailies are sorted here.
        var changed = 0;
        for (var last = 0; ;)
        {
            var after = last;
            var puzzles = await db.Puzzles.Where(p => p.Date != null && p.Id > after).OrderBy(p => p.Id).Take(BatchSize).ToListAsync(ct);
            if (puzzles.Count == 0) return changed;

            var before = changed;
            foreach (var puzzle in puzzles)
            {
                var payload = Filled(puzzle.PayloadJson, puzzle.LeagueId, logos);
                var secret = Filled(puzzle.SecretJson, puzzle.LeagueId, logos);
                if (payload is null && secret is null) continue;
                puzzle.PayloadJson = payload ?? puzzle.PayloadJson;
                puzzle.SecretJson = secret ?? puzzle.SecretJson;
                changed++;
            }
            if (changed > before) await db.SaveChangesAsync(ct);
            db.ClearTracked();
            last = puzzles[^1].Id;
        }
    }

    /// <summary>The JSON with its teams' missing logos filled in, or null when it has none to fill.</summary>
    private static string? Filled(string json, int leagueId, IReadOnlyDictionary<(int, string, string), string> logos) =>
        json.Contains("\"abbreviation\"", StringComparison.Ordinal) && JsonNode.Parse(json) is { } node && Fill(node, leagueId, logos)
            ? node.ToJsonString(GameJson.Options)
            : null;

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
