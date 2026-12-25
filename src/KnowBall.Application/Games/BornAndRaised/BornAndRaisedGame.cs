using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Application.Text;
using KnowBall.Domain;

namespace KnowBall.Application.Games.BornAndRaised;

/// <summary>One player to place on the map: what the card shows. Where he was born stays in the secret.</summary>
/// <param name="FromYear">First season (start year); null when unknown.</param>
public sealed record BornPlayer(int PlayerId, string Name, string? HeadshotUrl, string? Position, int? FromYear, int? ToYear, string? College);

public sealed record BornPayload(IReadOnlyList<BornPlayer> Players);

/// <param name="State">Postal code of the birth state, "IL", or province, "ON"; DC counts as a state.</param>
/// <param name="Place">The birthplace as the data has it, "Chicago"; null when only the point is known.</param>
public sealed record BornAnswer(int PlayerId, string Name, string? HeadshotUrl, string State, string StateName, string? Place, double Latitude, double Longitude);

/// <param name="Map">"north-america" for the NHL edition's map of Canada and the US; null for the US map.</param>
public sealed record BornSecret(IReadOnlyList<BornAnswer> Players, string? Map = null);

/// <summary>
/// Born and Raised: five US-born players, one at a time; tap the state each was born in. A first-try hit scores 2 and a
/// second-try hit 1, so a day is out of 10. A miss says how far the guessed state's middle is from the birthplace, which
/// way to go and whether the guess borders the right state. Six points or more wins the day. NBA, NFL and MLB: their
/// birthplaces have coordinates (from Wikidata), which the map turns into a state. The NHL edition plays on a map of
/// Canada's provinces and territories beside the states, with Canadian- and American-born players, at most
/// <see cref="MaxPerCountry"/> from either country a day.
/// </summary>
public sealed class BornAndRaisedGame(ITriviaDb db) : IPlaceGame
{
    public const string GameSlug = "born-and-raised";
    public const int Rounds = 5;
    public const int TriesPerRound = 2;
    public const int FirstTryPoints = 2;
    public const int SecondTryPoints = 1;
    public const int MaxPoints = Rounds * FirstTryPoints;
    /// <summary>The points that win the day and keep a streak going.</summary>
    public const int WinningPoints = 6;
    /// <summary>Dailies use this many of the best-known players born in a state; practice reaches further down.</summary>
    public const int DailyPool = 300;
    public const int PracticePool = 1200;

    /// <summary>The most states a day takes from one of the Census Bureau's four regions, or one of Canada's three.</summary>
    public const int MaxPerRegion = 2;
    /// <summary>On the NHL edition's map, the most players a day born in one country, so every day has both.</summary>
    public const int MaxPerCountry = 3;
    /// <summary>The name a secret gives the NHL edition's map.</summary>
    public const string NorthAmericaMap = "north-america";

    private static readonly Dictionary<string, string> Regions = new[]
    {
        ("Northeast", "CT ME MA NH RI VT NJ NY PA"),
        ("Midwest", "IL IN MI OH WI IA KS MN MO NE ND SD"),
        ("South", "DE DC FL GA MD NC SC VA WV AL KY MS TN AR LA OK TX"),
        ("West", "AZ CO ID MT NV NM UT WY AK CA HI OR WA"),
        // Canada: Ontario alone holds as many NHL birthplaces as the rest of the country, so it is a region of its own.
        ("Western Canada", "BC AB SK MB YT NT NU"),
        ("Ontario", "ON"),
        ("Eastern Canada", "QC NB NS PE NL"),
    }.SelectMany(r => r.Item2.Split(' ').Select(code => (code, region: r.Item1))).ToDictionary(x => x.code, x => x.region);

    /// <summary>The Census region a state is in (Northeast, Midwest, South or West), or a province's part of Canada.</summary>
    public static string RegionOf(string code) => Regions.GetValueOrDefault(code, "");


    public GameType Type => GameType.BornAndRaised;
    public string Slug => GameSlug;
    public string Name => "Born and Raised";
    /// <summary>The most taps a day can take, two a round; also the top of the points scale the stats count wins on.</summary>
    public int MaxGuesses => Rounds * TriesPerRound;
    public bool IsGenerated => true;
    public bool IncludesRetired => true;
    public IReadOnlyList<string> Leagues => [LeagueCodes.Nba, LeagueCodes.Nfl, LeagueCodes.Mlb, LeagueCodes.Nhl];
    /// <summary>Five players a puzzle, so repeats are read from the secrets.</summary>
    public bool ReadsRecentSecrets => true;

    public async Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        var size = context.Practice ? PracticePool : DailyPool;
        var hockey = context.League.Code == LeagueCodes.Nhl;
        var map = hockey ? StateMap.NorthAmerica : StateMap.Instance;
        var candidates = await db.Players.AsNoTracking()
            .Where(p => p.LeagueId == context.League.Id && p.BirthLatitude != null && p.BirthLongitude != null
                        && (hockey ? p.Country == "Canada" || p.Country == "USA" : p.Country == null || p.Country == "USA"))
            .OrderByDescending(p => p.Popularity).ThenBy(p => p.Id)
            .Take(size * 2)
            .ToListAsync(cancellationToken);

        var recent = new HashSet<int>();
        foreach (var json in context.RecentSecrets ?? [])
        {
            if (TryRead(json) is { } old) recent.UnionWith(old.Players.Select(p => p.PlayerId));
        }

        var placed = candidates
            .Select(p => (Player: p, State: map.Find(p.BirthLatitude!.Value, p.BirthLongitude!.Value, hockey ? p.Country : null)))
            .Where(c => c.State is not null)
            .Take(size)
            .ToList();
        var fresh = placed.Where(c => !recent.Contains(c.Player.Id)).ToList();
        // Repeats only once the fresh players cannot fill five states, or on the NHL map cannot give each country its share.
        int States(IEnumerable<(Player Player, MapState? State)> pool) => pool.Select(c => c.State!.Code).Distinct().Count();
        var share = Rounds - MaxPerCountry;
        if (States(fresh) < Rounds
            || hockey && (States(fresh.Where(c => StateMap.IsProvince(c.State!.Code))) < share || States(fresh.Where(c => !StateMap.IsProvince(c.State!.Code))) < share))
            fresh = placed;

        var picked = new List<(Player Player, MapState State)>();
        while (picked.Count < Rounds)
        {
            var open = fresh.Where(c => picked.All(p => p.Player.Id != c.Player.Id && p.State.Code != c.State!.Code)).ToList();
            if (open.Count == 0) return null;
            // At most two from one region, so a day reaches at least three of the four; any state once none is left.
            var spread = open.Where(c => picked.Count(p => RegionOf(p.State.Code) == RegionOf(c.State!.Code)) < MaxPerRegion).ToList();
            if (spread.Count > 0) open = spread;
            // On the NHL map, both countries every day.
            var mixed = open.Where(c => picked.Count(p => StateMap.IsProvince(p.State.Code) == StateMap.IsProvince(c.State!.Code)) < MaxPerCountry).ToList();
            if (hockey && mixed.Count > 0) open = mixed;
            var choice = WeightedPick.From(open, c => c.Player.Popularity + 5, context.Random);
            picked.Add((choice.Player, choice.State!));
        }

        // The best-known player goes first, to ease the player in.
        picked = picked.OrderByDescending(p => p.Player.Popularity).ThenBy(p => p.Player.Id).ToList();
        var payload = new BornPayload(picked.Select(p => new BornPlayer(
            p.Player.Id, p.Player.FullName, p.Player.HeadshotUrl, p.Player.Position, p.Player.FromYear, p.Player.ToYear, Colleges.Main(p.Player.College))).ToList());
        var secret = new BornSecret(picked.Select(p => new BornAnswer(
            p.Player.Id, p.Player.FullName, p.Player.HeadshotUrl, p.State.Code, p.State.Name, Town(p.Player.BirthPlace),
            p.Player.BirthLatitude!.Value, p.Player.BirthLongitude!.Value)).ToList(), hockey ? NorthAmericaMap : null);
        return new GeneratedPuzzle(null, GameJson.Write(payload), GameJson.Write(secret));
    }

    public PlaceJudgement Judge(Puzzle puzzle, IReadOnlyList<GuessRecord> guesses, string place, Guid? requestId)
    {
        var secret = GameJson.Read<BornSecret>(puzzle.SecretJson);
        var continent = secret.Map == NorthAmericaMap;
        var map = continent ? StateMap.NorthAmerica : StateMap.Instance;
        if (map[place.Trim()] is not { } state)
            return new PlaceJudgement(null, continent ? "Pick a province or state on the map." : "Pick a state on the map.");
        var (round, tried) = Progress(guesses);
        if (round >= Rounds) return new PlaceJudgement(null, "This puzzle is finished.");
        if (tried.Contains(state.Code)) return new PlaceJudgement(null, $"You already tried {state.Name}.");

        var answer = secret.Players[round];
        var correct = state.Code == answer.State;
        var feedback = new JsonObject { ["round"] = round, ["state"] = state.Code };
        if (correct)
        {
            feedback["points"] = tried.Count == 0 ? FirstTryPoints : SecondTryPoints;
        }
        else
        {
            feedback["miles"] = (int)Math.Round(StateMap.Miles(state.Middle[1], state.Middle[0], answer.Latitude, answer.Longitude));
            feedback["direction"] = StateMap.Direction(state.Middle[1], state.Middle[0], answer.Latitude, answer.Longitude);
            if (state.Neighbours.Contains(answer.State)) feedback["nextDoor"] = true;
        }
        // The round is over on a hit or its last miss: say where he was born, so the page can show it before the next player.
        if (correct || tried.Count + 1 >= TriesPerRound)
            feedback["answer"] = new JsonObject
            {
                ["state"] = answer.State, ["stateName"] = answer.StateName, ["place"] = answer.Place,
                ["latitude"] = answer.Latitude, ["longitude"] = answer.Longitude,
            };

        return new PlaceJudgement(new GuessRecord(answer.PlayerId, state.Name, null, correct, feedback, requestId, Place: state.Code));
    }

    public PlaceScore Score(IReadOnlyList<GuessRecord> guesses)
    {
        var points = guesses.Sum(g => g.Correct ? (int?)g.Feedback?["points"] ?? 0 : 0);
        var complete = Progress(guesses).Round >= Rounds;
        return new PlaceScore(points, complete, complete && points >= WinningPoints);
    }

    public Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken) =>
        throw new NotSupportedException("Born and Raised is played with places on a map, not players.");

    /// <summary>The card shows everything from the start; each round's answer comes with the guess that ends it.</summary>
    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete) => null;

    public JsonNode Reveal(Puzzle puzzle) =>
        new JsonObject { ["players"] = GameJson.Node(GameJson.Read<BornSecret>(puzzle.SecretJson).Players) };

    /// <summary>The round the guesses have reached (Rounds once all are done), and the states already tried in it.</summary>
    private static (int Round, List<string> Tried) Progress(IReadOnlyList<GuessRecord> guesses)
    {
        var round = 0;
        var tried = new List<string>();
        foreach (var guess in guesses)
        {
            tried.Add(guess.Place ?? "");
            if (!guess.Correct && tried.Count < TriesPerRound) continue;
            round++;
            tried.Clear();
        }
        return (round, tried);
    }

    /// <summary>The town alone: MLB's and the NHL's records say "Vineland, NJ" or "Kingston, ON", and the page adds the state's own name.</summary>
    internal static string? Town(string? place) => place?.Split(',')[0].Trim() is { Length: > 0 } town ? town : null;

    private static BornSecret? TryRead(string json)
    {
        try { return GameJson.Read<BornSecret>(json); }
        catch (System.Text.Json.JsonException) { return null; }
    }
}
