namespace KnowBall.Application.Import;

/// <summary>
/// The full record of a league: everyone who ever played, season by season. Loaded in bulk a
/// few times a year, unlike <see cref="IPlayerSource"/>, which is the nightly roster check.
/// </summary>
public interface IHistorySource
{
    /// <summary>Stable name used on the command line and in ImportRun.Source.</summary>
    string Name { get; }
    Task<HistorySnapshot> FetchAsync(CancellationToken cancellationToken);
}

/// <param name="IdSource">Namespace of the player ids, e.g. "bref".</param>
/// <param name="LatestSeason">Start year of the newest season in the data.</param>
/// <param name="KeepSeasonLines">
/// <param name="TeamSeasons">Each team's record by season, when the source has it.</param>
/// <param name="KeepSeasonLines">
/// False for a record that only says which team a player was on each season: the lines still build the
/// stops of a career, but no stat rows or awards are stored or even loaded. A player can also opt out on his own.
/// </param>
public sealed record HistorySnapshot(
    string LeagueCode,
    string IdSource,
    int LatestSeason,
    IReadOnlyList<HistoryTeam> Teams,
    IReadOnlyList<HistoryPlayer> Players,
    bool KeepSeasonLines = true,
    IReadOnlyList<HistoryTeamSeason>? TeamSeasons = null);

/// <summary>A team's regular-season record. <paramref name="TeamKey"/> is what season rows call the team.</summary>
/// <param name="OvertimeLosses">Hockey's losses in overtime or a shootout, which are not in <paramref name="Losses"/>.</param>
public sealed record HistoryTeamSeason(string TeamKey, int Season, int Wins, int Losses, bool MadePlayoffs, int Ties = 0, int OvertimeLosses = 0);

/// <param name="Key">What season rows call the team.</param>
/// <param name="ActiveTo">Last season under this name; null while it still plays.</param>
/// <param name="FranchiseKey">Key of the team this one became; null for a current team.</param>
public sealed record HistoryTeam(string Key, SourceTeam Team, int? ActiveFrom, int? ActiveTo, string? FranchiseKey);

/// <param name="JerseyNumber">The number last worn, when the record has it.</param>
/// <param name="HeadshotUrl">A link to the player's photo, when the record has one.</param>
/// <param name="Popularity">A fame score the source worked out itself; null to score the career from its season lines and awards.</param>
/// <param name="KeepSeasonLines">False when the lines only say which team he was on: they build his stops, but no stat rows are stored.</param>
/// <param name="BirthPlace">"Oak Park, IL", when the record has it.</param>
/// <param name="Country">The country of birth, when the record has it.</param>
/// <param name="OtherIds">The same player's ids in other sources, by source, for linking later: "pfr" → "BradTo00".</param>
public sealed record HistoryPlayer(
    string ExternalId,
    string FirstName,
    string LastName,
    string? Position,
    int? HeightInches,
    int? WeightLbs,
    DateOnly? BirthDate,
    string? College,
    int? FromYear,
    int? ToYear,
    bool HallOfFame,
    int? DraftYear,
    int? DraftNumber,
    IReadOnlyList<HistorySeason> Seasons,
    IReadOnlyList<HistoryAward> Awards,
    string? JerseyNumber = null,
    string? HeadshotUrl = null,
    double? Popularity = null,
    bool KeepSeasonLines = true,
    string? BirthPlace = null,
    string? Country = null,
    IReadOnlyDictionary<string, string>? OtherIds = null);

/// <summary>
/// One line of a player's record, in the order played. A season split between teams has one
/// line per team (<see cref="IsSeasonTotal"/> false) and a combined line with no team.
/// </summary>
public sealed record HistorySeason(
    int Season,
    string? TeamKey,
    bool IsSeasonTotal,
    int? Games,
    double? MinutesPerGame,
    double? PointsPerGame,
    double? ReboundsPerGame,
    double? AssistsPerGame,
    string StatsJson = "{}");

public sealed record HistoryAward(int Season, string Type);

/// <summary>Award type names shared by the importer and the games.</summary>
public static class AwardTypes
{
    public const string AllStar = "AllStar";
    public const string Mvp = "MVP";
    public const string DefensivePlayer = "DPOY";
    public const string Rookie = "ROY";
    public const string SixthMan = "SMOY";
    public const string MostImproved = "MIP";
    public const string Clutch = "ClutchPOY";
    /// <summary>The ABA's MVP and Rookie of the Year (1967-68 to 1975-76): its own awards, never the NBA's.</summary>
    public const string AbaMvp = "ABAMVP";
    public const string AbaRookie = "ABAROY";
    /// <summary>Followed by 1, 2 or 3 for first, second or third team.</summary>
    public const string AllLeague = "AllNBA";
    public const string AllDefense = "AllDefense";
    public const string AllRookie = "AllRookie";

    // Football. MVP and DPOY are shared with basketball.
    public const string OffensivePlayer = "OPOY";
    public const string OffensiveRookie = "OROY";
    public const string DefensiveRookie = "DROY";
    public const string Comeback = "CPOY";
    public const string SuperBowlMvp = "SBMVP";
    /// <summary>Followed by 1 or 2 for the AP first or second team.</summary>
    public const string AllPro = "AllPro";
    public const string ProBowl = "ProBowl";

    // Hockey. MVP (the Hart) and ROY (the Calder) are shared with basketball.
    public const string ArtRoss = "ArtRoss";
    public const string RocketRichard = "RocketRichard";
    public const string Norris = "Norris";
    public const string Vezina = "Vezina";
    public const string ConnSmythe = "ConnSmythe";
    public const string TedLindsay = "TedLindsay";
    public const string Selke = "Selke";
    public const string LadyByng = "LadyByng";
    public const string StanleyCup = "StanleyCup";

    /// <summary>The hockey trophies, apart from the Hart, that make a player famous.</summary>
    public static readonly IReadOnlySet<string> MajorHockeyAwards =
        new HashSet<string> { ArtRoss, RocketRichard, Norris, Vezina, ConnSmythe, TedLindsay, Selke };
    // Baseball. MVP, Rookie of the Year and All-Star are shared with basketball.
    public const string CyYoung = "CyYoung";
    public const string WorldSeriesMvp = "WSMVP";
    public const string GoldGlove = "GoldGlove";
    public const string SilverSlugger = "SilverSlugger";
}

/// <summary>Links between data sources, and facts only the linking source has (birthplaces).</summary>
public interface ICrosswalkSource
{
    string Name { get; }
    /// <summary>The leagues it can link: whose history ids it knows.</summary>
    IReadOnlyCollection<string> Leagues { get; }
    Task<IReadOnlyList<CrosswalkEntry>> FetchAsync(string leagueCode, CancellationToken cancellationToken);
}

/// <param name="KeySource">Namespace of <paramref name="KeyValue"/>, e.g. "bref".</param>
/// <param name="Ids">The same player's ids elsewhere: "nba" → 2544, "espn" → 1966.</param>
/// <param name="BroadPlace">The birthplace is only a country or state, so it has no point and any stored point is cleared.</param>
public sealed record CrosswalkEntry(
    string KeySource,
    string KeyValue,
    IReadOnlyDictionary<string, string> Ids,
    string? BirthPlace = null,
    string? Country = null,
    double? Latitude = null,
    double? Longitude = null,
    bool BroadPlace = false);
