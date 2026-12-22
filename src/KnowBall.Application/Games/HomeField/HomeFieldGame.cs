using System.Globalization;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using KnowBall.Application.Games.BornAndRaised;
using KnowBall.Domain;

namespace KnowBall.Application.Games.HomeField;

/// <summary>
/// One home venue from Data/venues.json, made by scripts/build-home-field-venues.py from scripts/home-field-venues.txt
/// with each venue's coordinates from its Wikipedia article.
/// </summary>
/// <param name="League">League code: "nba", "nfl", "mlb" or "nhl".</param>
/// <param name="Teams">Nicknames of that league's teams that called it home, "Rams", "Chargers".</param>
/// <param name="State">Postal code, "CA".</param>
/// <param name="To">Last season as home; null while it still is.</param>
public sealed record Venue(string League, string Name, IReadOnlyList<string> Teams, string City, string State, int From, int? To, double Latitude, double Longitude)
{
    /// <summary>Two venues can share a name (both Yankee Stadiums), so the name and first season tell them apart.</summary>
    public string Key => $"{Name}|{From}";

    public bool Current => To is null;
}

/// <summary>What the card shows for one venue: its name, its teams and its years. Where it is stays in the secret.</summary>
public sealed record HomeFieldClue(string Name, IReadOnlyList<string> Teams, int From, int? To);

public sealed record HomeFieldPayload(IReadOnlyList<HomeFieldClue> Venues);

public sealed record HomeFieldAnswer(string Key, string Name, IReadOnlyList<string> Teams, string City, string State, int From, int? To, double Latitude, double Longitude);

public sealed record HomeFieldSecret(IReadOnlyList<HomeFieldAnswer> Venues);

/// <summary>
/// Home Field: five arenas, stadiums or ballparks from one league, one at a time; drop a pin where each one stands (or
/// stood). Each venue shows its name, the teams that played there and its years. A pin within 40 miles scores 3, within
/// 120 miles 2 and within 300 miles 1, so a day is out of 15; nine or more wins. One pin a venue, and every pin says how
/// far off it was. US venues only, since the map is the United States; Canadian teams' homes are left out.
/// </summary>
public sealed class HomeFieldGame : IPlaceGame
{
    public const string GameSlug = "home-field";
    public const int Rounds = 5;
    /// <summary>Points for a pin within each distance, closest first.</summary>
    public static readonly IReadOnlyList<(double Miles, int Points)> Rings = [(40, 3), (120, 2), (300, 1)];
    public const int MaxPoints = Rounds * 3;
    /// <summary>The points that win the day and keep a streak going.</summary>
    public const int WinningPoints = 9;
    /// <summary>A day takes at least this many venues still in use and this many former ones, when the league has them.</summary>
    public const int MinCurrent = 2;
    public const int MinFormer = 2;
    /// <summary>The most venues a day takes from one of the Census Bureau's four regions.</summary>
    public const int MaxPerRegion = 2;

    private static readonly Lazy<IReadOnlyList<Venue>> Shared = new(Load);
    private readonly StateMap _map = StateMap.Instance;

    public HomeFieldGame() : this(Shared.Value) { }

    /// <summary>For tests: a game over a given list of venues.</summary>
    public HomeFieldGame(IReadOnlyList<Venue> venues) => Venues = venues;

    /// <summary>Every venue in every league.</summary>
    public IReadOnlyList<Venue> Venues { get; }

    /// <summary>The shipped list, for tests that check the data itself.</summary>
    public static IReadOnlyList<Venue> AllVenues => Shared.Value;

    public GameType Type => GameType.HomeField;
    public string Slug => GameSlug;
    public string Name => "Home Field";
    /// <summary>The top of the points scale, which the stats count wins on.</summary>
    public int MaxGuesses => MaxPoints;
    public string Prompt => "Drop a pin on the map.";
    public bool IsGenerated => true;
    public bool IncludesRetired => true;
    public IReadOnlyList<string> Leagues => [LeagueCodes.Nba, LeagueCodes.Nfl, LeagueCodes.Mlb, LeagueCodes.Nhl];
    /// <summary>Five venues a puzzle, so repeats are read from the secrets.</summary>
    public bool ReadsRecentSecrets => true;

    public Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        var league = Venues.Where(v => v.League == context.League.Code).ToList();
        var recent = new HashSet<string>();
        foreach (var json in context.RecentSecrets ?? [])
        {
            if (TryRead(json) is { } old) recent.UnionWith(old.Venues.Select(v => v.Key));
        }

        var fresh = league.Where(v => !recent.Contains(v.Key)).ToList();
        // Repeats only once the fresh venues cannot fill a day.
        if (fresh.Select(v => v.Name).Distinct().Count() < Rounds) fresh = league;

        var picked = new List<Venue>();
        while (picked.Count < Rounds)
        {
            // Never the same name twice in a day: two Yankee Stadiums would read as one.
            var open = fresh.Where(v => picked.All(p => p.Name != v.Name)).ToList();
            if (open.Count == 0) return Task.FromResult<GeneratedPuzzle?>(null);
            var left = Rounds - picked.Count;
            var needCurrent = Math.Max(0, MinCurrent - picked.Count(p => p.Current));
            var needFormer = Math.Max(0, MinFormer - picked.Count(p => !p.Current));
            // Once the slots left are all owed to one kind, take that kind, if there is any.
            if (needCurrent >= left && open.Any(v => v.Current)) open = open.Where(v => v.Current).ToList();
            else if (needFormer >= left && open.Any(v => !v.Current)) open = open.Where(v => !v.Current).ToList();
            // At most two from one region, so a day crosses the map; any region once none is left.
            var spread = open.Where(v => picked.Count(p => Region(p) == Region(v)) < MaxPerRegion).ToList();
            if (spread.Count > 0) open = spread;
            picked.Add(open[context.Random.Next(open.Count)]);
        }

        // The ones still in use go first, to ease the player in; then the old ones, newest first.
        picked = picked.OrderBy(v => v.Current ? 0 : 1).ThenByDescending(v => v.To ?? int.MaxValue).ThenBy(v => v.Key, StringComparer.Ordinal).ToList();
        var payload = new HomeFieldPayload(picked.Select(v => new HomeFieldClue(v.Name, v.Teams, v.From, v.To)).ToList());
        var secret = new HomeFieldSecret(picked.Select(v => new HomeFieldAnswer(
            v.Key, v.Name, v.Teams, v.City, v.State, v.From, v.To, v.Latitude, v.Longitude)).ToList());
        return Task.FromResult<GeneratedPuzzle?>(new GeneratedPuzzle(null, GameJson.Write(payload), GameJson.Write(secret)));
    }

    public PlaceJudgement Judge(Puzzle puzzle, IReadOnlyList<GuessRecord> guesses, string place, Guid? requestId)
    {
        if (ParsePin(place) is not { } pin) return new PlaceJudgement(null, "Drop a pin on the map.");
        if (_map.Find(pin.Latitude, pin.Longitude) is not { } state || state.Code is "AK" or "HI")
            return new PlaceJudgement(null, "Drop the pin inside the lower 48 states.");
        var round = guesses.Count;
        if (round >= Rounds) return new PlaceJudgement(null, "This puzzle is finished.");

        var answer = GameJson.Read<HomeFieldSecret>(puzzle.SecretJson).Venues[round];
        var miles = StateMap.Miles(pin.Latitude, pin.Longitude, answer.Latitude, answer.Longitude);
        var points = PointsFor(miles);
        var feedback = new JsonObject
        {
            ["round"] = round,
            ["miles"] = (int)Math.Round(miles),
            ["points"] = points,
            // Each venue gets one pin, so its answer always comes with it.
            ["answer"] = new JsonObject
            {
                ["name"] = answer.Name, ["city"] = answer.City, ["state"] = answer.State,
                ["latitude"] = answer.Latitude, ["longitude"] = answer.Longitude,
            },
        };
        if (points < 3) feedback["direction"] = StateMap.Direction(pin.Latitude, pin.Longitude, answer.Latitude, answer.Longitude);
        // A pin counts as right when it scores; the place keeps the point, the name the state it landed in.
        return new PlaceJudgement(new GuessRecord(0, state.Name, null, points > 0, feedback, requestId, Place: Format(pin)));
    }

    public PlaceScore Score(IReadOnlyList<GuessRecord> guesses)
    {
        var points = guesses.Sum(g => (int?)g.Feedback?["points"] ?? 0);
        var complete = guesses.Count >= Rounds;
        return new PlaceScore(points, complete, complete && points >= WinningPoints);
    }

    /// <summary>A pin as it is saved, "40.81,-74.07", however many decimals it came with; anything else as given.</summary>
    public string Normalize(string place) => ParsePin(place) is { } pin ? Format(pin) : place;

    /// <summary>Points for a pin this many miles away: 3, 2, 1 or 0.</summary>
    public static int PointsFor(double miles) => Rings.FirstOrDefault(r => miles <= r.Miles).Points;

    /// <summary>"40.81,-74.07" as a point; null for anything else, or a point off the globe.</summary>
    public static (double Latitude, double Longitude)? ParsePin(string place)
    {
        var parts = place.Split(',');
        if (parts.Length != 2) return null;
        if (!double.TryParse(parts[0], NumberStyles.Float, CultureInfo.InvariantCulture, out var lat)) return null;
        if (!double.TryParse(parts[1], NumberStyles.Float, CultureInfo.InvariantCulture, out var lon)) return null;
        if (!double.IsFinite(lat) || !double.IsFinite(lon) || Math.Abs(lat) > 90 || Math.Abs(lon) > 180) return null;
        return (lat, lon);
    }

    /// <summary>A pin as it is saved: two decimals, under a mile, which is as close as a tap on the map can be.</summary>
    private static string Format((double Latitude, double Longitude) pin) =>
        string.Create(CultureInfo.InvariantCulture, $"{Math.Round(pin.Latitude, 2):0.00},{Math.Round(pin.Longitude, 2):0.00}");

    public Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken) =>
        throw new NotSupportedException("Home Field is played with pins on a map, not players.");

    /// <summary>The card shows everything from the start; each venue's answer comes with its pin.</summary>
    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete) => null;

    public JsonNode Reveal(Puzzle puzzle) =>
        new JsonObject { ["venues"] = GameJson.Node(GameJson.Read<HomeFieldSecret>(puzzle.SecretJson).Venues) };

    private static string Region(Venue venue) => BornAndRaisedGame.RegionOf(venue.State);

    private static HomeFieldSecret? TryRead(string json)
    {
        try { return GameJson.Read<HomeFieldSecret>(json); }
        catch (JsonException) { return null; }
    }

    private static IReadOnlyList<Venue> Load()
    {
        var asm = Assembly.GetExecutingAssembly();
        var name = asm.GetManifestResourceNames().Single(n => n.EndsWith("HomeField.Data.venues.json", StringComparison.Ordinal));
        using var stream = asm.GetManifestResourceStream(name)!;
        return JsonSerializer.Deserialize<List<Venue>>(stream, GameJson.Options)
               ?? throw new InvalidOperationException("venues.json is empty");
    }
}
