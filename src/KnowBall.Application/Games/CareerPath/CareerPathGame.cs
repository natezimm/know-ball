using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Application.Text;
using KnowBall.Domain;

namespace KnowBall.Application.Games.CareerPath;

/// <summary>
/// One stop on the journey. <see cref="To"/> is the year the last season ended (an NBA or NHL season ends the year
/// after it starts; the NFL's is named for the year it starts); null if the player is still there.
/// </summary>
public sealed record CareerStop(string Team, string Abbreviation, string? LogoUrl, int From, int? To, int Seasons);

public sealed record CareerPayload(IReadOnlyList<CareerStop> Stops);

public sealed record CareerHint(string Label, string? Value);

/// <param name="Accepted">Everyone whose career ran through the same franchises in the same order; any of them is a right answer.</param>
/// <param name="Franchises">The franchise behind each stop, for telling a wrong guess which stops it shares.</param>
public sealed record CareerSecret(
    int PlayerId,
    string Name,
    string? HeadshotUrl,
    IReadOnlyList<int> Accepted,
    IReadOnlyList<int> Franchises,
    IReadOnlyList<CareerHint> Hints);

/// <summary>
/// Every team a player has been on, in order: who is it? Six guesses, and each miss unlocks a
/// hint (position, draft, college or country, initials) and says which of the stops the guess shares.
/// NBA, NFL and NHL editions.
/// </summary>
public sealed class CareerPathGame(ITriviaDb db) : IGame
{
    /// <summary>A path needs at least this many franchises to be a puzzle.</summary>
    public const int MinFranchises = 3;
    /// <summary>Answers are drawn from this many of the best-known players with a long enough path.</summary>
    public const int PoolSize = 250;
    /// <summary>Answers played at least one season from this year on, so most stops are teams people know.</summary>
    public const int MinLastSeason = 1990;
    /// <summary>The NFL record starts in 1990, so only careers that began then or later have every stop.</summary>
    public const int NflMinFirstSeason = 1990;
    /// <summary>The NHL record starts with 1979-80, the first season after the WHA merger.</summary>
    public const int NhlMinFirstSeason = 1979;

    private Dictionary<int, LeaguePaths> _paths = [];

    public const string GameSlug = "career-path";

    public GameType Type => GameType.CareerPath;
    public string Slug => GameSlug;
    public string Name => "Career Path";
    public int MaxGuesses => 6;
    public bool IsGenerated => true;
    public bool IncludesRetired => true;
    public IReadOnlyList<string> Leagues => [LeagueCodes.Nba, LeagueCodes.Nfl, LeagueCodes.Mlb, LeagueCodes.Nhl];

    public async Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        var paths = await PathsAsync(context.League.Id, cancellationToken);
        if (paths.Pool.Count == 0) return null;

        var fresh = paths.Pool.Where(p => !context.RecentAnswerIds.Contains(p.Id)).ToList();
        if (fresh.Count == 0) fresh = paths.Pool;
        var answerId = WeightedPick.From(fresh, p => p.Popularity + 10, context.Random).Id;

        var answer = await db.Players.AsNoTracking()
            .Include(p => p.Stints).ThenInclude(s => s.Team)
            .FirstAsync(p => p.Id == answerId, cancellationToken);

        var stints = answer.Stints.OrderBy(s => s.Order).ToList();
        // An NBA season (2003-04) ends the year after it starts; an NFL or MLB season is named for the year it starts.
        var endsNextYear = LeagueCodes.SeasonEndsNextYear(context.League.Code);
        var stops = stints
            .Select(s => new CareerStop(
                s.Team!.FullName,
                s.Team.Abbreviation,
                s.Team.LogoUrl,
                s.StartSeason,
                endsNextYear ? s.EndSeason + 1 : s.EndSeason,
                s.Seasons > 0 ? s.Seasons : (s.EndSeason ?? context.AsOf.Year) - s.StartSeason + 1))
            .ToList();

        var path = paths.ByPlayer[answerId];
        var accepted = paths.ByPlayer.Where(p => p.Value.SequenceEqual(path)).Select(p => p.Key).Order().ToList();

        var secret = new CareerSecret(
            answer.Id, answer.FullName, answer.HeadshotUrl, accepted,
            stints.Select(s => s.Team!.FranchiseId ?? s.Team.Id).ToList(),
            HintsFor(answer, context.League.Code));
        return new GeneratedPuzzle(answer.Id, GameJson.Write(new CareerPayload(stops)), GameJson.Write(secret), Difficulty: stops.Count);
    }

    public async Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken)
    {
        var secret = GameJson.Read<CareerSecret>(puzzle.SecretJson);

        var played = (await db.PlayerTeamStints.AsNoTracking()
                .Where(s => s.PlayerId == guess.Id)
                .Select(s => s.Team!.FranchiseId ?? s.TeamId)
                .ToListAsync(cancellationToken))
            .ToHashSet();

        var shared = new JsonArray();
        for (var i = 0; i < secret.Franchises.Count; i++)
        {
            if (played.Contains(secret.Franchises[i])) shared.Add(i);
        }

        return new GuessEvaluation(secret.Accepted.Contains(guess.Id), new JsonObject { ["shared"] = shared });
    }

    /// <summary>One hint opens per wrong guess; the labels of the locked ones are shown so the player knows what is coming.</summary>
    public bool OffersGiveUp => true;

    /// <summary>A hint spends a guess to open the next clue, by its label, without naming anyone.</summary>
    public JsonNode? Hint(Puzzle puzzle, IReadOnlyList<GuessRecord> earlier)
    {
        var hints = GameJson.Read<CareerSecret>(puzzle.SecretJson).Hints;
        var misses = earlier.Count(g => g.IsMiss);
        return misses < hints.Count ? JsonValue.Create(hints[misses].Label) : null;
    }

    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete)
    {
        var hints = GameJson.Read<CareerSecret>(puzzle.SecretJson).Hints;
        var open = complete ? hints.Count : Math.Min(misses, hints.Count);
        return new JsonObject
        {
            ["hints"] = new JsonArray(hints
                .Select((h, i) => (JsonNode)new JsonObject { ["label"] = h.Label, ["value"] = i < open ? h.Value : null })
                .ToArray()),
        };
    }

    public JsonNode Reveal(Puzzle puzzle)
    {
        var secret = GameJson.Read<CareerSecret>(puzzle.SecretJson);
        return new JsonObject
        {
            ["playerId"] = secret.PlayerId,
            ["name"] = secret.Name,
            ["headshotUrl"] = secret.HeadshotUrl,
            // How many other players share this exact path and would also have counted.
            ["alsoAccepted"] = Math.Max(0, secret.Accepted.Count - 1),
        };
    }

    /// <param name="league">
    /// The edition. Most NHL players never went to college, so the NHL's hint is where he is from. In MLB, where most
    /// players come from high school or abroad, a player with no college gets his birthplace
    /// ("Born: Santo Domingo, Dominican Republic") rather than his country.
    /// </param>
    internal static IReadOnlyList<CareerHint> HintsFor(Player player, string? league = null)
    {
        var draft = player.DraftYear is { } year
            ? player.DraftNumber is { } pick ? $"{year}, pick {pick}" : year.ToString(System.Globalization.CultureInfo.InvariantCulture)
            : "Undrafted";
        var origin = league == LeagueCodes.Nhl && player.Country is not null
            ? new CareerHint("From", player.Country)
            : Colleges.Main(player.College) is { } college
                ? new CareerHint(Colleges.IsHighSchool(college) ? "High school" : "College", college)
                : league == LeagueCodes.Mlb && player.BirthPlace is not null
                    ? new CareerHint("Born", player.BirthPlace)
                : new CareerHint("From", player.Country ?? "No college listed");

        return
        [
            new CareerHint("Position", player.Position ?? "Unknown"),
            new CareerHint("Drafted", draft),
            origin,
            new CareerHint("Initials", Initials(player.FullName)),
        ];
    }

    /// <summary>"Shai Gilgeous-Alexander" → "S. G."</summary>
    internal static string Initials(string fullName) =>
        string.Join(' ', fullName
            .Split(' ', StringSplitOptions.RemoveEmptyEntries)
            .Where(part => char.IsLetter(part[0]) && !IsSuffix(part))
            .Select(part => $"{char.ToUpperInvariant(part[0])}."));

    private static bool IsSuffix(string part) =>
        part.TrimEnd('.').ToLowerInvariant() is "jr" or "sr" or "ii" or "iii" or "iv";

    /// <summary>Collapses a run of stops with one franchise: the Sonics and the Thunder are one stop for matching.</summary>
    internal static int[] FranchisePath(IEnumerable<int> franchiseIds)
    {
        var path = new List<int>();
        foreach (var id in franchiseIds)
        {
            if (path.Count == 0 || path[^1] != id) path.Add(id);
        }
        return path.ToArray();
    }

    private sealed record LeaguePaths(Dictionary<int, int[]> ByPlayer, List<(int Id, double Popularity)> Pool);

    /// <summary>Every player's franchise path, loaded once per request or import run.</summary>
    private async Task<LeaguePaths> PathsAsync(int leagueId, CancellationToken ct)
    {
        if (_paths.TryGetValue(leagueId, out var cached)) return cached;

        var stints = await db.PlayerTeamStints.AsNoTracking()
            .Where(s => s.Player!.LeagueId == leagueId)
            .Select(s => new { s.PlayerId, s.Order, Franchise = s.Team!.FranchiseId ?? s.TeamId })
            .ToListAsync(ct);

        var byPlayer = stints
            .GroupBy(s => s.PlayerId)
            .ToDictionary(g => g.Key, g => FranchisePath(g.OrderBy(s => s.Order).Select(s => s.Franchise)));

        var eligible = byPlayer.Where(p => p.Value.Length >= MinFranchises).Select(p => p.Key).ToHashSet();
        var code = await db.Leagues.Where(l => l.Id == leagueId).Select(l => l.Code).FirstOrDefaultAsync(ct);
        var candidates = db.Players.AsNoTracking()
            .Where(p => p.LeagueId == leagueId && (p.ToYear == null || p.ToYear >= MinLastSeason));
        if (code == LeagueCodes.Nfl)
        {
            candidates = candidates.Where(p => p.FromYear != null && p.FromYear >= NflMinFirstSeason
                                               && (p.Position == null || !ScoutingReport.ScoutingReportGame.NeverAnswers.Contains(p.Position)));
        }
        else if (code == LeagueCodes.Nhl)
        {
            candidates = candidates.Where(p => p.FromYear != null && p.FromYear >= NhlMinFirstSeason);
        }
        var popularity = await candidates.Select(p => new { p.Id, p.Popularity }).ToListAsync(ct);

        var pool = popularity
            .Where(p => eligible.Contains(p.Id))
            .OrderByDescending(p => p.Popularity).ThenBy(p => p.Id)
            .Take(PoolSize)
            .Select(p => (p.Id, p.Popularity))
            .ToList();

        return _paths[leagueId] = new LeaguePaths(byPlayer, pool);
    }
}
