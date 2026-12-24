using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Application.Import;
using KnowBall.Application.Text;
using KnowBall.Domain;

namespace KnowBall.Application.Games.WrongLocker;

/// <summary>A player in a locker: all the round shows of him.</summary>
public sealed record LockerPlayer(int Id, string Name, string? HeadshotUrl);

/// <summary>One locker room: four players in the order they stand, one of whom does not belong.</summary>
public sealed record LockerRound(IReadOnlyList<LockerPlayer> Players);

public sealed record LockerPayload(IReadOnlyList<LockerRound> Rounds);

/// <param name="Odd">The player who does not belong.</param>
/// <param name="Kind">What sort of link the other three share: one of <see cref="LockerKinds"/>.</param>
/// <param name="Key">The link itself, such as "college:duke" or "season:12:2015", which keeps it from coming back too soon.</param>
/// <param name="Link">The link in words: "All three went to Duke."</param>
/// <param name="Logo">For a team link, that team's logo; null for the other kinds.</param>
public sealed record LockerAnswer(LockerPlayer Odd, string Kind, string Key, string Link, string? Logo = null);

public sealed record LockerSecret(IReadOnlyList<LockerAnswer> Rounds);

/// <summary>The kinds of link a round can be built on, as stored in the secret.</summary>
public static class LockerKinds
{
    public const string College = "college";
    public const string Draft = "draft";
    public const string Season = "season";
    public const string Award = "award";

    public static readonly IReadOnlyList<string> All = [College, Draft, Season, Award];

    /// <summary>The hint a miss gives: which kind of link to look for, not the link itself.</summary>
    public static string Hint(string kind) => kind switch
    {
        College => "Three of them went to the same school.",
        Draft => "Three of them came out of the same draft class.",
        Season => "Three of them were teammates in one season.",
        Award => "Three of them won the same award.",
        _ => "Three of them share something.",
    };
}

/// <summary>
/// Five locker rooms of four players each. In every room three players share one thing (a school, a draft class,
/// a team in one season or an award) and one does not belong: tap him. Finding him is free; three wrong taps over
/// the five rooms end the day. A wrong tap tells you what kind of link to look for.
/// <para>
/// The generator refuses a room unless it can prove the answer: the three share the link, the odd player is known
/// not to (his school or draft year is on record, and for a team link he never played for that franchise), and no
/// other three of the four share anything at all that the generator has on record, including softer links such as a
/// franchise, an All-Star selection or the Hall of Fame. A player is in at most one room a day, so a tap names its room.
/// </para>
/// <para>
/// The three come from one era and the odd player's career sits in it too, so the years never give him away. Links
/// rest across the dailies and the latest practice rounds, so round after round brings new schools, teams and classes.
/// </para>
/// </summary>
public sealed class WrongLockerGame(ITriviaDb db) : IGame
{
    public const string GameSlug = "wrong-locker";
    public const int RoundCount = 5;
    public const int PlayersPerRound = 4;
    /// <summary>Rooms are filled from this many of the league's best-known players, so the names are recognisable.</summary>
    public const int PoolSize = 600;
    /// <summary>A link is not used again until this many of the game's puzzles have gone by.</summary>
    public const int LinkRestPuzzles = 30;
    /// <summary>A player does not stand in a room again until this many puzzles have gone by, when the pool allows.</summary>
    public const int PlayerRestPuzzles = 5;
    /// <summary>At most this many rooms a day are built on the same kind of link.</summary>
    public const int MaxRoundsPerKind = 2;
    /// <summary>When the pool is too small for <see cref="LinkRestPuzzles"/>, links from this many puzzles still rest.</summary>
    public const int ShortLinkRestPuzzles = 10;
    /// <summary>The middles of the three sharing players' careers are at most this many years apart.</summary>
    public const int MaxTrioSpread = 10;
    /// <summary>The middle of the odd player's career is at most this many years from the three's, so his era gives nothing away.</summary>
    public const int MaxEraGap = 6;

    public GameType Type => GameType.WrongLocker;
    public string Slug => GameSlug;
    public string Name => "Wrong Locker";
    /// <summary>Wrong taps allowed over the whole day; finding the odd player is free.</summary>
    public int MaxGuesses => 3;
    public bool LimitsMisses => true;
    /// <summary>Links and players are kept from repeating through the secret.</summary>
    public bool ReadsRecentSecrets => true;
    public bool IsGenerated => true;
    public bool IncludesRetired => true;
    public IReadOnlyList<string> Leagues => [LeagueCodes.Nba, LeagueCodes.Nfl, LeagueCodes.Mlb, LeagueCodes.Nhl];

    public int AnswersIn(Puzzle puzzle) => GameJson.Read<LockerSecret>(puzzle.SecretJson).Rounds.Count;

    public async Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        var people = await LoadAsync(context.League, cancellationToken);
        if (people.Count < PlayersPerRound * RoundCount) return null;

        var recent = (context.RecentSecrets ?? []).Select(ReadSecret).OfType<LockerSecret>().ToList();
        HashSet<string> LinksOf(int puzzles) => recent.TakeLast(puzzles).SelectMany(s => s.Rounds).Select(r => r.Key).ToHashSet();
        var restingLinks = LinksOf(LinkRestPuzzles);
        var restingPlayers = recent.TakeLast(PlayerRestPuzzles)
            .SelectMany(s => s.Rounds).Select(r => r.Odd.Id).ToHashSet();

        // A strict pass first; if the pool is too small for it, let recently seen players back in, then older links.
        // Only a league too small for all of that may mix eras in a room, and only then bring back every link.
        return Build(people, context, restingLinks, restingPlayers, sameEra: true)
            ?? Build(people, context, restingLinks, [], sameEra: true)
            ?? Build(people, context, LinksOf(ShortLinkRestPuzzles), [], sameEra: true)
            ?? Build(people, context, restingLinks, [], sameEra: false)
            ?? Build(people, context, [], [], sameEra: false);
    }

    public Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken)
    {
        var secret = GameJson.Read<LockerSecret>(puzzle.SecretJson);
        var payload = GameJson.Read<LockerPayload>(puzzle.PayloadJson);
        for (var i = 0; i < secret.Rounds.Count; i++)
        {
            var round = secret.Rounds[i];
            if (round.Odd.Id == guess.Id)
                return Task.FromResult(new GuessEvaluation(true, new JsonObject { ["round"] = i, ["link"] = round.Link, ["logo"] = round.Logo }));
            if (payload.Rounds[i].Players.Any(p => p.Id == guess.Id))
                return Task.FromResult(new GuessEvaluation(false, new JsonObject { ["round"] = i, ["hint"] = LockerKinds.Hint(round.Kind) }));
        }
        return Task.FromResult(new GuessEvaluation(false));
    }

    /// <summary>Every room is in the payload from the start; what a tap uncovers comes back with the guess.</summary>
    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete) => null;

    public JsonNode Reveal(Puzzle puzzle) =>
        new JsonObject
        {
            ["rounds"] = new JsonArray(GameJson.Read<LockerSecret>(puzzle.SecretJson).Rounds
                .Select(r => (JsonNode)new JsonObject { ["odd"] = GameJson.Node(r.Odd), ["link"] = r.Link, ["logo"] = r.Logo })
                .ToArray()),
        };

    /// <summary>
    /// Whether a room has exactly one answer: every one of <paramref name="three"/> has <paramref name="link"/>,
    /// <paramref name="odd"/> does not, and no other three of the four share a link the fourth lacks.
    /// </summary>
    internal static bool IsClear(IReadOnlyList<ISet<string>> three, ISet<string> odd, string link)
    {
        if (three.Count != PlayersPerRound - 1 || odd.Contains(link) || three.Any(t => !t.Contains(link))) return false;
        // Something all four share is no clue at all, so only links some of them lack can mislead.
        var everyone = new HashSet<string>(odd);
        foreach (var t in three) everyone.IntersectWith(t);
        for (var left = 0; left < three.Count; left++)
        {
            var shared = new HashSet<string>(odd);
            shared.ExceptWith(everyone);
            for (var i = 0; i < three.Count; i++)
                if (i != left) shared.IntersectWith(three[i]);
            if (shared.Count > 0) return false;
        }
        return true;
    }

    private static LockerSecret? ReadSecret(string json)
    {
        try { return GameJson.Read<LockerSecret>(json); }
        catch (System.Text.Json.JsonException) { return null; }
    }

    private static GeneratedPuzzle? Build(List<Person> people, GenerationContext context, HashSet<string> restingLinks, HashSet<int> restingPlayers, bool sameEra)
    {
        var random = context.Random;
        var used = new HashSet<int>();
        var usedLinks = new HashSet<string>();
        var kindCounts = LockerKinds.All.ToDictionary(k => k, _ => 0);
        var rounds = new List<(LockerAnswer Answer, List<Person> Four)>();

        // Every kind once in a random order, then a fifth room of any kind.
        var plan = LockerKinds.All.OrderBy(_ => random.Next()).ToList();
        while (plan.Count < RoundCount) plan.Add(LockerKinds.All[random.Next(LockerKinds.All.Count)]);

        foreach (var wanted in plan)
        {
            var kinds = new[] { wanted }.Concat(LockerKinds.All.Where(k => k != wanted).OrderBy(_ => random.Next()));
            (LockerAnswer, List<Person>)? room = null;
            foreach (var kind in kinds)
            {
                if (kindCounts[kind] >= MaxRoundsPerKind) continue;
                room = Room(people, kind, context, used, usedLinks, restingLinks, restingPlayers, sameEra);
                if (room is not null) break;
            }
            if (room is not { } built) return null;

            rounds.Add(built);
            kindCounts[built.Item1.Kind]++;
            usedLinks.Add(built.Item1.Key);
            foreach (var p in built.Item2) used.Add(p.Id);
        }

        var payload = new LockerPayload(rounds
            .Select(r => new LockerRound(r.Four.OrderBy(_ => random.Next()).Select(p => p.Ref).ToList()))
            .ToList());
        var secret = new LockerSecret(rounds.Select(r => r.Answer).ToList());
        return new GeneratedPuzzle(null, GameJson.Write(payload), GameJson.Write(secret));
    }

    /// <summary>One room built on a link of <paramref name="kind"/>, or null when none can be proved.</summary>
    private static (LockerAnswer, List<Person>)? Room(
        List<Person> people, string kind, GenerationContext context, HashSet<int> used, HashSet<string> usedLinks,
        HashSet<string> restingLinks, HashSet<int> restingPlayers, bool sameEra)
    {
        var random = context.Random;
        var free = people.Where(p => !used.Contains(p.Id) && !restingPlayers.Contains(p.Id)).ToList();
        var groups = free
            .SelectMany(p => p.Links.Where(l => l.StartsWith(kind + ":", StringComparison.Ordinal)).Select(l => (Link: l, Person: p)))
            .GroupBy(x => x.Link, x => x.Person)
            .Where(g => g.Count() >= PlayersPerRound - 1 && !usedLinks.Contains(g.Key) && !restingLinks.Contains(g.Key))
            .Select(g => (Link: g.Key, Members: g.ToList()))
            .ToList();
        if (groups.Count == 0) return null;

        // Groups of well-known players come up more often, but only by the square root of their fame, so the few
        // famous groups (a dynasty, a big school) do not crowd out the rest day after day.
        var order = groups
            .Select(g => (Group: g, Roll: random.NextDouble() * Math.Sqrt(g.Members.OrderByDescending(p => p.Popularity).Take(3).Sum(p => p.Popularity + 10))))
            .OrderByDescending(x => x.Roll)
            .Take(40)
            .Select(x => x.Group);

        foreach (var (link, group) in order)
        {
            for (var attempt = 0; attempt < 6; attempt++)
            {
                if (PickThree(group, random, sameEra) is not { } three) continue;
                var (from, to) = (three.Min(p => p.First), three.Max(p => p.Last));
                var middle = three.Average(p => p.Middle);
                var franchise = kind == LockerKinds.Season ? FranchiseOf(link, three[0]) : null;
                var school = kind == LockerKinds.College ? SchoolStem(three[0].Labels[link]) : null;
                var candidates = free
                    .Where(p => !three.Contains(p) && !p.Links.Contains(link) && Knows(p, kind) && (franchise is null || !p.Links.Contains(franchise))
                                && (school is null || !p.Schools.Contains(school)))
                    // The odd one out played in the same years as the three, so his era gives nothing away.
                    .Where(p => !sameEra || SameEra(p, from, to, middle))
                    .OrderByDescending(p => SameEra(p, from, to, middle))
                    .ThenBy(_ => random.Next())
                    .Take(80);
                foreach (var odd in candidates)
                {
                    if (!IsClear(three.Select(p => (ISet<string>)p.Links).ToList(), odd.Links, link)) continue;
                    var answer = new LockerAnswer(odd.Ref, kind, link, Describe(link, three[0].Labels[link]), three[0].Logos.GetValueOrDefault(link));
                    return (answer, [.. three, odd]);
                }
            }
        }
        return null;
    }

    /// <summary>
    /// Three of the group, the first by fame. With <paramref name="sameEra"/> the others come from players whose careers
    /// sit near his, so a school or an award does not put a 1970s star beside a 2010s one; null when he has no such company.
    /// </summary>
    private static List<Person>? PickThree(List<Person> group, Random random, bool sameEra)
    {
        var known = sameEra ? group.Where(p => p.HasEra).ToList() : group;
        if (known.Count < PlayersPerRound - 1) return null;
        var first = WeightedPick.From(known, p => p.Popularity + 10, random);
        var left = known.Where(p => p != first && (!sameEra || Math.Abs(p.Middle - first.Middle) <= MaxTrioSpread / 2.0)).ToList();
        var three = new List<Person> { first };
        while (three.Count < PlayersPerRound - 1)
        {
            if (left.Count == 0) return null;
            var pick = WeightedPick.From(left, p => p.Popularity + 10, random);
            three.Add(pick);
            left.Remove(pick);
        }
        return three;
    }

    /// <summary>Whether a player's career overlaps the years <paramref name="from"/> to <paramref name="to"/> and centres near <paramref name="middle"/>.</summary>
    internal static bool SameEra(int first, int last, int from, int to, double middle) =>
        first > 0 && first <= to && last >= from && Math.Abs((first + last) / 2.0 - middle) <= MaxEraGap;

    private static bool SameEra(Person p, int from, int to, double middle) => SameEra(p.First, p.Last, from, to, middle);

    /// <summary>Whether the player's record is full enough to prove he lacks a link of this kind.</summary>
    private static bool Knows(Person p, string kind) => kind switch
    {
        LockerKinds.College => p.HasCollege,
        LockerKinds.Draft => p.HasDraft,
        _ => true,
    };

    private static string? FranchiseOf(string seasonLink, Person member) =>
        member.Franchises.TryGetValue(seasonLink, out var franchise) ? franchise : null;

    /// <summary>
    /// A school's name without its bracket, lower case: "miami" for both "Miami" and "Miami (FL)". The records write one
    /// school both ways, so an odd player whose school might be the three's is never used.
    /// </summary>
    internal static string SchoolStem(string school) => school.Split('(')[0].Trim().ToLowerInvariant();

    /// <summary>A school as a sentence names it: the NHL's "Univ. of Michigan" is "the University of Michigan".</summary>
    private static string SchoolName(string label)
    {
        var name = label.Replace("Univ.", "University", StringComparison.Ordinal);
        return name.StartsWith("University of ", StringComparison.Ordinal) ? $"the {name}" : name;
    }

    internal static string Describe(string link, string text) => text switch
    {
        var label when link.StartsWith(LockerKinds.College + ":", StringComparison.Ordinal) => $"All three went to {SchoolName(label)}.",
        var label when link.StartsWith(LockerKinds.Draft + ":", StringComparison.Ordinal) => $"All three were drafted in {label}.",
        var label when link.StartsWith(LockerKinds.Season + ":", StringComparison.Ordinal) => $"All three played for the {label}.",
        var label => $"All three won {label}.",
    };

    /// <param name="Links">Everything this player could be grouped by, link and softer links alike.</param>
    /// <param name="Labels">Each groupable link in words.</param>
    /// <param name="Schools">The <see cref="SchoolStem"/> of every school he went to.</param>
    /// <param name="Franchises">For each team-season link, the link of that team's franchise.</param>
    private sealed record Person(
        int Id, string Name, string? HeadshotUrl, double Popularity, bool HasCollege, bool HasDraft, int First, int Last,
        HashSet<string> Links, Dictionary<string, string> Labels, Dictionary<string, string> Franchises, Dictionary<string, string> Logos,
        HashSet<string> Schools)
    {
        public LockerPlayer Ref => new(Id, Name, HeadshotUrl);
        /// <summary>Whether his playing years are on record, so his era can be compared.</summary>
        public bool HasEra => First > 0;
        public double Middle => (First + Last) / 2.0;
    }

    /// <summary>The league's best-known players with every link they have, from the database.</summary>
    private async Task<List<Person>> LoadAsync(League league, CancellationToken ct)
    {
        var players = await db.Players.AsNoTracking()
            .Where(p => p.LeagueId == league.Id)
            .OrderByDescending(p => p.Popularity).ThenBy(p => p.Id)
            .Take(PoolSize)
            .Select(p => new { p.Id, p.FullName, p.HeadshotUrl, p.Popularity, p.College, p.DraftYear, p.FromYear, p.ToYear, p.IsHallOfFame })
            .ToListAsync(ct);
        var ids = players.Select(p => p.Id).ToList();
        var teams = await db.Teams.AsNoTracking().Where(t => t.LeagueId == league.Id)
            .Select(t => new { t.Id, t.City, t.Name, t.FranchiseId, t.LogoUrl }).ToDictionaryAsync(t => t.Id, ct);
        var lines = (await db.PlayerSeasonStats.AsNoTracking()
                .Where(s => ids.Contains(s.PlayerId) && s.TeamId != null)
                .Select(s => new { s.PlayerId, s.Season, TeamId = s.TeamId!.Value })
                .ToListAsync(ct))
            .ToLookup(s => s.PlayerId);
        var stints = (await db.PlayerTeamStints.AsNoTracking()
                .Where(s => ids.Contains(s.PlayerId))
                .Select(s => new { s.PlayerId, s.TeamId, s.StartSeason, s.EndSeason, s.Seasons })
                .ToListAsync(ct))
            .ToLookup(s => s.PlayerId);
        var awards = (await db.Awards.AsNoTracking()
                .Where(a => ids.Contains(a.PlayerId))
                .Select(a => new { a.PlayerId, a.Type })
                .ToListAsync(ct))
            .ToLookup(a => a.PlayerId, a => a.Type);
        var splitYears = LeagueCodes.SeasonEndsNextYear(league.Code);

        var people = new List<Person>();
        foreach (var p in players)
        {
            var links = new HashSet<string>(StringComparer.Ordinal);
            var labels = new Dictionary<string, string>(StringComparer.Ordinal);
            var franchises = new Dictionary<string, string>(StringComparer.Ordinal);
            var logos = new Dictionary<string, string>(StringComparer.Ordinal);

            // A transfer belongs to every school he went to, so he never counts as an outsider at any of them.
            var colleges = Colleges.All(p.College);
            foreach (var college in colleges)
            {
                var key = $"{LockerKinds.College}:{college.ToLowerInvariant()}";
                links.Add(key);
                labels[key] = college;
            }
            if (p.DraftYear is { } year)
            {
                var key = $"{LockerKinds.Draft}:{year}";
                links.Add(key);
                labels[key] = $"{year}";
            }

            // Team-seasons from the season lines, and from the stints for players without lines (NFL linemen). A stint
            // can join two spells with the same team across a gap, so its range counts only when it has a season for
            // every year in it. Every stint still counts for the franchise, which only ever rules a player out.
            var seasons = lines[p.Id].Select(s => (s.TeamId, s.Season)).ToHashSet();
            var lastLine = seasons.Count > 0 ? seasons.Max(s => s.Season) : (int?)null;
            foreach (var s in stints[p.Id])
            {
                if (teams.TryGetValue(s.TeamId, out var stintTeam)) links.Add($"franchise:{stintTeam.FranchiseId ?? stintTeam.Id}");
                var end = s.EndSeason ?? Math.Max(s.StartSeason, lastLine ?? p.ToYear ?? s.StartSeason);
                if (end - s.StartSeason + 1 > s.Seasons) continue;
                for (var season = s.StartSeason; season <= end; season++) seasons.Add((s.TeamId, season));
            }
            foreach (var (teamId, season) in seasons)
            {
                if (!teams.TryGetValue(teamId, out var team)) continue;
                var key = $"{LockerKinds.Season}:{teamId}:{season}";
                var franchise = $"franchise:{team.FranchiseId ?? team.Id}";
                links.Add(key);
                links.Add(franchise);
                franchises[key] = franchise;
                if (team.LogoUrl is { } logo) logos[key] = logo;
                var name = splitYears ? $"{season}–{(season + 1) % 100:00}" : $"{season}";
                labels[key] = $"{name} {team.City} {team.Name}".Trim();
            }

            foreach (var type in awards[p.Id].Distinct())
            {
                if (AwardName(type, league.Code) is { } name)
                {
                    var key = $"{LockerKinds.Award}:{type}";
                    links.Add(key);
                    labels[key] = name;
                }
                else if (SoftAward(type) is { } soft) links.Add(soft);
            }
            if (p.IsHallOfFame) links.Add("hall-of-fame");

            var first = seasons.Count > 0 ? seasons.Min(s => s.Season) : p.FromYear ?? p.DraftYear ?? 0;
            var last = seasons.Count > 0 ? seasons.Max(s => s.Season) : p.ToYear ?? first;
            people.Add(new Person(p.Id, p.FullName, p.HeadshotUrl, p.Popularity, colleges.Count > 0, p.DraftYear is not null,
                first, last, links, labels, franchises, logos, colleges.Select(SchoolStem).ToHashSet(StringComparer.Ordinal)));
        }
        return people;
    }

    /// <summary>The awards a room can be built on, in words, or null for one it cannot.</summary>
    internal static string? AwardName(string type, string league) => (type, league) switch
    {
        (AwardTypes.Mvp, LeagueCodes.Nhl) => "the Hart Trophy",
        (AwardTypes.Rookie, LeagueCodes.Nhl) => "the Calder Trophy",
        (AwardTypes.Mvp, _) => "MVP",
        (AwardTypes.DefensivePlayer, _) => "Defensive Player of the Year",
        (AwardTypes.Rookie, _) => "Rookie of the Year",
        (AwardTypes.SixthMan, _) => "Sixth Man of the Year",
        (AwardTypes.MostImproved, _) => "Most Improved Player",
        (AwardTypes.OffensivePlayer, _) => "Offensive Player of the Year",
        (AwardTypes.OffensiveRookie, _) => "Offensive Rookie of the Year",
        (AwardTypes.DefensiveRookie, _) => "Defensive Rookie of the Year",
        (AwardTypes.Comeback, _) => "Comeback Player of the Year",
        (AwardTypes.SuperBowlMvp, _) => "Super Bowl MVP",
        (AwardTypes.CyYoung, _) => "the Cy Young",
        (AwardTypes.WorldSeriesMvp, _) => "World Series MVP",
        (AwardTypes.ArtRoss, _) => "the Art Ross Trophy",
        (AwardTypes.RocketRichard, _) => "the Rocket Richard Trophy",
        (AwardTypes.Norris, _) => "the Norris Trophy",
        (AwardTypes.Vezina, _) => "the Vezina Trophy",
        (AwardTypes.ConnSmythe, _) => "the Conn Smythe Trophy",
        (AwardTypes.Selke, _) => "the Selke Trophy",
        (AwardTypes.TedLindsay, _) => "the Ted Lindsay Award",
        (AwardTypes.LadyByng, _) => "the Lady Byng Trophy",
        _ => null,
    };

    /// <summary>
    /// Honours too common to build a room on that a fan would still notice three players share, so the clarity check
    /// counts them: an All-Star, All-League or All-Pro pick, a Pro Bowl, a Stanley Cup, a Gold Glove or a Silver Slugger.
    /// </summary>
    private static string? SoftAward(string type) => type switch
    {
        AwardTypes.AllStar or AwardTypes.ProBowl => "all-star",
        AwardTypes.GoldGlove => "gold-glove",
        AwardTypes.SilverSlugger => "silver-slugger",
        _ when type.StartsWith(AwardTypes.AllLeague, StringComparison.Ordinal) || type.StartsWith(AwardTypes.AllPro, StringComparison.Ordinal) => "all-league",
        AwardTypes.StanleyCup => "champion",
        _ => null,
    };
}
