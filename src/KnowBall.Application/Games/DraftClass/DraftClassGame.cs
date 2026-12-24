using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Application.Import;
using KnowBall.Application.Text;
using KnowBall.Domain;

namespace KnowBall.Application.Games.DraftClass;

/// <summary>One of the five on the board: what the player sees before the order is known.</summary>
public sealed record DraftProspect(int PlayerId, string Name, string? HeadshotUrl, string? Position, string? College, DraftTeam? Team = null);

/// <param name="Year">The draft: 2003 is the 2003 draft.</param>
/// <param name="Players">The five, shuffled so they are never in pick order.</param>
public sealed record DraftPayload(int Year, IReadOnlyList<DraftProspect> Players);

/// <summary>One pick as the reveal shows it: where he went, and a line on how his career went.</summary>
public sealed record DraftPick(int PlayerId, string Name, string? HeadshotUrl, int Pick, string Career, DraftTeam? Team = null);

/// <summary>The team a player spent his first season with, which is nearly always the team that drafted him.</summary>
public sealed record DraftTeam(string Name, string Abbreviation, string? LogoUrl);

/// <param name="Key">The draft year, "2003", which keeps a class from coming round again too soon.</param>
/// <param name="Picks">The five in the order they were picked.</param>
public sealed record DraftSecret(string Key, IReadOnlyList<DraftPick> Picks);

/// <summary>How close a player was put to his real place: in it, one place off, or further.</summary>
public static class DraftMarks
{
    public const string Exact = "exact";
    public const string Near = "near";
    public const string Far = "far";
}

/// <summary>
/// Five players from one draft class, shuffled: put them back in the order they were picked. Three tries; after each,
/// every player shows whether he stands in his real place, one place off, or further away. The reveal gives each pick
/// number and a line on the career that followed. NBA classes since 1980, NFL classes since 1999, MLB classes since
/// the first draft in 1965 and NHL classes since the first Entry Draft in 1979.
/// </summary>
public sealed class DraftClassGame(ITriviaDb db) : IOrderGame
{
    public const string GameSlug = "draft-class";
    public const int Size = 5;
    /// <summary>The five are picked at least this many places apart, so the order is a matter of knowing rather than a coin flip.</summary>
    public const int MinGap = 3;
    /// <summary>Each class's best-known players that a board is drawn from.</summary>
    public const int ClassPool = 12;
    public const int NbaFirstClass = 1980;
    /// <summary>The first NFL class whose players have season stats, as in the other NFL editions.</summary>
    public const int NflFirstClass = 1999;
    /// <summary>The first MLB draft.</summary>
    public const int MlbFirstClass = 1965;
    /// <summary>The first NHL Entry Draft; the Amateur Drafts before it took few players, most of whom never played.</summary>
    public const int NhlFirstClass = 1979;

    public GameType Type => GameType.DraftClass;
    public string Slug => GameSlug;
    public string Name => "Draft Class";
    /// <summary>Tries at the whole order.</summary>
    public int MaxGuesses => 3;
    public bool IsGenerated => true;
    public bool IncludesRetired => true;
    /// <summary>Repeats are by draft class and by player, which only the secret records.</summary>
    public bool ReadsRecentSecrets => true;
    public IReadOnlyList<string> Leagues => [LeagueCodes.Nba, LeagueCodes.Nfl, LeagueCodes.Mlb, LeagueCodes.Nhl];

    public async Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        var classes = await ClassesAsync(context, cancellationToken);
        if (classes.Count == 0) return null;

        // The players and classes of recent puzzles: a class is not used again while a fresh one is left, and a player
        // is left out of a board when the class has enough others.
        var lastUsed = new Dictionary<int, int>();
        var recentPlayers = new HashSet<int>();
        var recent = context.RecentSecrets ?? [];
        for (var i = 0; i < recent.Count; i++)
        {
            if (Read(recent[i]) is not { } secret) continue;
            if (int.TryParse(secret.Key, CultureInfo.InvariantCulture, out var year)) lastUsed[year] = i;
            recentPlayers.UnionWith(secret.Picks.Select(p => p.PlayerId));
        }

        var fresh = classes.Where(c => !lastUsed.ContainsKey(c.Key)).ToList();
        var ordered = new List<int>();
        while (fresh.Count > 0)
        {
            var pick = WeightedPick.From(fresh, c => c.Value.Take(Size).Sum(p => p.Popularity) + 1, context.Random);
            ordered.Add(pick.Key);
            fresh.Remove(pick);
        }
        ordered.AddRange(classes.Keys.Where(lastUsed.ContainsKey).OrderBy(y => lastUsed[y]));

        foreach (var year in ordered)
        {
            var pool = classes[year];
            var unseen = pool.Where(p => !recentPlayers.Contains(p.Id)).ToList();
            var five = Board(unseen.Count >= Size ? unseen : pool, context.Random);
            if (five is not null) return await BuildAsync(year, five, context.Random, context.League.Code, cancellationToken);
        }
        return null;
    }

    public Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken) =>
        throw new NotSupportedException("Draft Class is played by order; see EvaluateOrder.");

    public GuessEvaluation? EvaluateOrder(Puzzle puzzle, IReadOnlyList<int> order)
    {
        var picks = GameJson.Read<DraftSecret>(puzzle.SecretJson).Picks;
        var place = picks.Select((p, i) => (p.PlayerId, i)).ToDictionary(x => x.PlayerId, x => x.i);
        if (order.Count != picks.Count || order.Distinct().Count() != order.Count || !order.All(place.ContainsKey)) return null;

        var marks = order.Select((id, slot) => Math.Abs(place[id] - slot) switch
        {
            0 => DraftMarks.Exact,
            1 => DraftMarks.Near,
            _ => DraftMarks.Far,
        }).ToList();
        var feedback = new JsonObject
        {
            ["order"] = new JsonArray(order.Select(id => (JsonNode)id).ToArray()),
            ["marks"] = new JsonArray(marks.Select(m => (JsonNode)m).ToArray()),
        };
        return new GuessEvaluation(marks.All(m => m == DraftMarks.Exact), feedback);
    }

    /// <summary>The board is in the payload from the start; each try's marks are in its feedback.</summary>
    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete) => null;

    public JsonNode Reveal(Puzzle puzzle) =>
        new JsonObject { ["picks"] = GameJson.Node(GameJson.Read<DraftSecret>(puzzle.SecretJson).Picks) };

    /// <summary>
    /// Five players at least <see cref="MinGap"/> picks apart, drawn by fame from the class's best known. A class too
    /// bunched for that, such as a small test league, settles for five different picks. Null if it has not five at all.
    /// </summary>
    internal static List<Prospect>? Board(IReadOnlyList<Prospect> pool, Random random)
    {
        foreach (var gap in new[] { MinGap, 1 })
        {
            for (var attempt = 0; attempt < 20; attempt++)
            {
                var chosen = new List<Prospect>();
                var left = pool.ToList();
                while (chosen.Count < Size && left.Count > 0)
                {
                    var next = WeightedPick.From(left, p => (p.Popularity + 5) * (p.Popularity + 5), random);
                    left.Remove(next);
                    if (chosen.All(c => Math.Abs(c.Pick - next.Pick) >= gap)) chosen.Add(next);
                }
                if (chosen.Count == Size) return chosen;
            }
        }
        return null;
    }

    /// <summary>
    /// Every class with five or more drafted players who went on to play, each with its <see cref="ClassPool"/> best known.
    /// The latest class is last year's, so every board has at least a season played.
    /// </summary>
    private async Task<Dictionary<int, List<Prospect>>> ClassesAsync(GenerationContext context, CancellationToken ct)
    {
        var football = context.League.Code == LeagueCodes.Nfl;
        var first = FirstClass(context.League.Code);
        var last = context.AsOf.Year - 1;
        var never = ScoutingReport.ScoutingReportGame.NeverAnswers;
        var rows = await db.Players.AsNoTracking()
            .Where(p => p.LeagueId == context.League.Id && p.DraftYear >= first && p.DraftYear <= last && p.DraftNumber > 0 && p.FromYear != null)
            .Where(p => !football || p.Position == null || !never.Contains(p.Position))
            .Select(p => new Prospect(p.Id, p.DraftYear!.Value, p.DraftNumber!.Value, p.Popularity))
            .ToListAsync(ct);

        return rows
            .GroupBy(p => p.Year)
            .Select(g => (g.Key, Pool: g.OrderByDescending(p => p.Popularity).ThenBy(p => p.Pick).Take(ClassPool).ToList()))
            .Where(c => c.Pool.Select(p => p.Pick).Distinct().Count() >= Size)
            .OrderBy(c => c.Key)
            .ToDictionary(c => c.Key, c => c.Pool);
    }

    /// <summary>The first draft class a league's boards are drawn from.</summary>
    public static int FirstClass(string league) => league switch
    {
        LeagueCodes.Nfl => NflFirstClass,
        LeagueCodes.Mlb => MlbFirstClass,
        LeagueCodes.Nhl => NhlFirstClass,
        _ => NbaFirstClass,
    };

    private async Task<GeneratedPuzzle> BuildAsync(int year, List<Prospect> five, Random random, string league, CancellationToken ct)
    {
        var ids = five.Select(p => p.Id).ToList();
        var players = await db.Players.AsNoTracking()
            .Include(p => p.Awards)
            .Include(p => p.Stints).ThenInclude(s => s.Team)
            .Where(p => ids.Contains(p.Id))
            .ToDictionaryAsync(p => p.Id, ct);
        var seasons = (await db.PlayerSeasonStats.AsNoTracking()
                .Where(s => ids.Contains(s.PlayerId) && s.IsSeasonTotal)
                .Select(s => new { s.PlayerId, s.Season })
                .ToListAsync(ct))
            .GroupBy(s => s.PlayerId)
            .ToDictionary(g => g.Key, g => g.Select(s => s.Season).Distinct().Count());

        var inOrder = five.OrderBy(p => p.Pick).ToList();
        var secret = new DraftSecret(
            year.ToString(CultureInfo.InvariantCulture),
            inOrder.Select(p =>
            {
                var player = players[p.Id];
                return new DraftPick(p.Id, player.FullName, player.HeadshotUrl, p.Pick, Career(player, seasons.GetValueOrDefault(p.Id), league), FirstTeam(player));
            }).ToList());

        // Shuffled until no longer in pick order.
        var board = inOrder.ToList();
        do board = board.OrderBy(_ => random.Next()).ToList();
        while (board.Select(p => p.Id).SequenceEqual(inOrder.Select(p => p.Id)));
        var payload = new DraftPayload(year, board.Select(p =>
        {
            var player = players[p.Id];
            return new DraftProspect(p.Id, player.FullName, player.HeadshotUrl, player.Position, Colleges.Main(player.College), FirstTeam(player));
        }).ToList());

        // Lesser-known players, and picks close together, make a harder board.
        var fame = five.Average(p => p.Popularity);
        var spread = inOrder.Zip(inOrder.Skip(1), (a, b) => b.Pick - a.Pick).Min();
        var difficulty = (int)Math.Clamp(Math.Round(100 - fame + Math.Max(0, 10 - spread) * 3), 0, 100);
        return new GeneratedPuzzle(null, GameJson.Write(payload), GameJson.Write(secret), difficulty);
    }

    /// <summary>
    /// "15 seasons · 4× MVP · 19× All-Star", "9 seasons · 6× Pro Bowl · 2× All-Pro", "16 seasons · MVP · 2× Cy Young",
    /// "19 seasons · Hart Trophy · Conn Smythe", "1 season". The seasons come from his stat lines, or his first and last
    /// years when there are none; then his biggest honors, at most two, and the Hall of Fame.
    /// </summary>
    internal static string Career(Player player, int statSeasons, string league)
    {
        var count = statSeasons > 0 ? statSeasons
            : player.FromYear is { } from ? Math.Max(1, (player.ToYear ?? from) - from + 1) : 0;
        var parts = new List<string>();
        if (count > 0) parts.Add(count == 1 ? "1 season" : $"{count} seasons");

        var awards = player.Awards.Select(a => a.Type).ToList();
        int Times(Func<string, bool> match) => awards.Count(match);
        string Honor(int n, string name) => n == 1 ? name : $"{n}× {name}";
        var honors = new List<(int N, string Name)>();
        if (league == LeagueCodes.Nhl)
        {
            honors.Add((Times(a => a == AwardTypes.Mvp), "Hart Trophy"));
            honors.Add((Times(a => a == AwardTypes.ConnSmythe), "Conn Smythe"));
            honors.Add((Times(a => a == AwardTypes.Norris), "Norris Trophy"));
            honors.Add((Times(a => a == AwardTypes.Vezina), "Vezina Trophy"));
            honors.Add((Times(a => a == AwardTypes.ArtRoss), "Art Ross"));
            honors.Add((Times(a => a == AwardTypes.RocketRichard), "Rocket Richard"));
            honors.Add((Times(a => a == AwardTypes.Selke), "Selke Trophy"));
            honors.Add((Times(a => a == AwardTypes.StanleyCup), "Stanley Cup"));
            honors.Add((Times(a => a == AwardTypes.Rookie), "Calder Trophy"));
        }
        else if (league == LeagueCodes.Mlb)
        {
            honors.Add((Times(a => a == AwardTypes.Mvp), "MVP"));
            honors.Add((Times(a => a == AwardTypes.CyYoung), "Cy Young"));
            honors.Add((Times(a => a == AwardTypes.AllStar), "All-Star"));
            honors.Add((Times(a => a == AwardTypes.Rookie), "Rookie of the Year"));
        }
        else if (league == LeagueCodes.Nfl)
        {
            honors.Add((Times(a => a == AwardTypes.Mvp), "MVP"));
            honors.Add((Times(a => a == AwardTypes.AllPro + "1"), "All-Pro"));
            honors.Add((Times(a => a == AwardTypes.ProBowl), "Pro Bowl"));
            honors.Add((Times(a => a is AwardTypes.OffensiveRookie or AwardTypes.DefensiveRookie), "Rookie of the Year"));
        }
        else
        {
            honors.Add((Times(a => a == AwardTypes.Mvp), "MVP"));
            honors.Add((Times(a => a == AwardTypes.AllStar), "All-Star"));
            honors.Add((Times(a => a.StartsWith(AwardTypes.AllLeague, StringComparison.Ordinal)), "All-NBA"));
            honors.Add((Times(a => a == AwardTypes.Rookie), "Rookie of the Year"));
        }
        parts.AddRange(honors.Where(h => h.N > 0).Take(2).Select(h => Honor(h.N, h.Name)));
        if (player.IsHallOfFame) parts.Add("Hall of Fame");
        return parts.Count > 0 ? string.Join(" · ", parts) : "Never played a season";
    }

    /// <summary>His first team, from his earliest stint; null when no stint has a team.</summary>
    internal static DraftTeam? FirstTeam(Player player) =>
        player.Stints.Where(s => s.Team != null).OrderBy(s => s.Order).ThenBy(s => s.StartSeason).FirstOrDefault()?.Team is { } team
            ? new DraftTeam(team.FullName, team.Abbreviation, team.LogoUrl)
            : null;

    private static DraftSecret? Read(string secretJson)
    {
        try
        {
            return JsonSerializer.Deserialize<DraftSecret>(secretJson, GameJson.Options) is { Picks: not null } secret ? secret : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    /// <summary>A drafted player as the board is drawn from.</summary>
    internal sealed record Prospect(int Id, int Year, int Pick, double Popularity);
}
