using System.Text.Json;
using KnowBall.Application.Import;
using KnowBall.Infrastructure.Sources;

namespace KnowBall.UnitTests;

/// <summary>
/// Every name a team has played under, in every league, shows a logo: the one the league itself hosts for that era
/// where there is one (the NHL keeps every team's), otherwise the logo of the team it became. Only a team that folded
/// with no successor, and so has no logo anywhere we link to, keeps the lettered badge, and it has to be named here.
/// </summary>
public class TeamLogoTests
{
    /// <summary>
    /// Basketball teams of 1946-76 that folded without a successor in today's NBA: no league or ESPN source hosts a
    /// logo for them. A team leaves this list by getting a <c>logoUrl</c> in nba-team-history.json.
    /// </summary>
    private static readonly HashSet<string> NbaFoldedWithoutLogo =
    [
        "AND", "ANA", "BLB", "CAR", "CHS", "CLR", "DNN", "DTF", "FLO", "HSM", "INJ", "INO", "KEN", "LAS", "MMF", "MMP",
        "MMS", "MMT", "MNM", "MNP", "NOB", "OAK", "PIT", "PRO", "PTC", "PTP", "SDA", "SDS", "SHE", "SSL", "STB", "TRH",
        "UTS", "VIR", "WAT", "WSA", "WSC",
    ];

    [Fact]
    public void Every_nhl_team_name_has_the_logo_the_league_hosts_for_it()
    {
        var teams = NhlTeams.Instance.Value;
        var seen = teams.Former.Keys.ToDictionary(k => k, _ => (1990, 1995), StringComparer.OrdinalIgnoreCase);

        var history = teams.HistoryTeams(seen, 2025);

        Assert.Equal(teams.Current.Count + teams.Former.Count, history.Count);
        Assert.All(history, t => Assert.StartsWith("https://assets.nhle.com/logos/nhl/svg/", t.Team.LogoUrl));
        // The Coyotes in Phoenix wore their own logo, not Utah's or Arizona's.
        Assert.Equal("https://assets.nhle.com/logos/nhl/svg/PHX_20032004-20132014_light.svg", history.Single(t => t.Key == "PHX").Team.LogoUrl);
        Assert.Equal("https://assets.nhle.com/logos/nhl/svg/HFD_19921993-19961997_light.svg", history.Single(t => t.Key == "HFD").Team.LogoUrl);
    }

    [Fact]
    public void Every_nfl_team_name_has_a_logo()
    {
        var teams = NflTeams.Instance.Value;
        var seen = teams.Former.Keys.ToDictionary(k => k, _ => (1990, 1995), StringComparer.OrdinalIgnoreCase);

        var history = teams.HistoryTeams(seen, 2025);

        Assert.Equal(teams.Current.Count + teams.Former.Count, history.Count);
        Assert.All(history, t => Assert.StartsWith("https://", t.Team.LogoUrl));
        Assert.Equal(teams.Current["LV"].LogoUrl, history.Single(t => t.Key == "OAK").Team.LogoUrl);
        Assert.Equal(teams.Current["TEN"].LogoUrl, history.Single(t => t.Key == "OIL").Team.LogoUrl);
        Assert.Equal(teams.Current["WAS"].LogoUrl, history.Single(t => t.Key == "WASR").Team.LogoUrl);
    }

    [Fact]
    public void Every_nba_team_name_has_a_logo_unless_it_folded_without_a_successor()
    {
        var map = BrefCsvSource.TeamHistory.Value;
        var csv = "season,lg,team,abbreviation\n" + string.Join("\n",
            map.Former.Values.Select(f => $"1970,NBA,{f.City} {f.Name},{f.Code}")
                .Concat(TeamReference.Nba.Keys.Select(code => $"2026,NBA,{code},{map.Current.FirstOrDefault(c => c.Value == code).Key ?? code}")));

        var teams = BrefCsvSource.BuildTeams(CsvReader.Parse(csv), map, 2025);

        Assert.Equal(map.Former.Count + TeamReference.Nba.Count, teams.Count);
        var missing = teams.Where(t => t.Team.LogoUrl is null).Select(t => t.Key).Order().ToList();
        Assert.Equal(NbaFoldedWithoutLogo.Order(), missing);
        // A name on the list really has no team in today's NBA to borrow a logo from.
        Assert.All(NbaFoldedWithoutLogo, code => Assert.Null(map.CurrentFranchise(code)));

        Assert.Equal(TeamReference.Nba["OKC"].LogoUrl, teams.Single(t => t.Key == "SEA").Team.LogoUrl);
        Assert.Equal(TeamReference.Nba["CHA"].LogoUrl, teams.Single(t => t.Key == "CHA").Team.LogoUrl);
        Assert.Equal(TeamReference.Nba["WAS"].LogoUrl, teams.Single(t => t.Key == "WSB").Team.LogoUrl);
        Assert.Equal(TeamReference.Nba["BKN"].LogoUrl, teams.Single(t => t.Key == "NJN").Team.LogoUrl);
    }

    /// <summary>Every name an MLB club has played under since 1960, as the Stats API spells it.</summary>
    public static readonly TheoryData<int, string, string, int, int> MlbNamesSince1960 = new()
    {
        { 108, "Los Angeles Angels", "Angels", 1961, 1964 },
        { 108, "California Angels", "Angels", 1965, 1996 },
        { 108, "Anaheim Angels", "Angels", 1997, 2004 },
        { 114, "Cleveland Indians", "Indians", 1960, 2021 },
        { 117, "Houston Colt 45's", "Colt 45's", 1962, 1964 },
        { 120, "Montreal Expos", "Expos", 1969, 2004 },
        { 133, "Kansas City Athletics", "Athletics", 1960, 1967 },
        { 133, "Oakland Athletics", "Athletics", 1968, 2024 },
        { 139, "Tampa Bay Devil Rays", "Devil Rays", 1998, 2007 },
        { 140, "Washington Senators", "Senators", 1961, 1971 },
        { 142, "Washington Senators", "Senators", 1960, 1960 },
        { 144, "Milwaukee Braves", "Braves", 1960, 1965 },
        { 146, "Florida Marlins", "Marlins", 1993, 2011 },
        { 158, "Seattle Pilots", "Pilots", 1969, 1969 },
    };

    [Theory]
    [MemberData(nameof(MlbNamesSince1960))]
    public void Every_former_mlb_name_shows_its_clubs_logo(int id, string name, string club, int from, int to)
    {
        var teams = new MlbTeams();
        for (var season = from; season <= to; season++) AddSeason(teams, season, id, name, club);
        AddSeason(teams, 2025, id, $"Today's {club}", "Today");

        var former = teams.HistoryTeams().Single(t => t.Key == $"{id}-{from}");

        Assert.Equal(name, $"{former.Team.City} {former.Team.Name}".Trim());
        Assert.Equal(MlbStatsFiles.LogoUrl(id.ToString(System.Globalization.CultureInfo.InvariantCulture)), former.Team.LogoUrl);
    }

    private static void AddSeason(MlbTeams teams, int season, int id, string name, string club)
    {
        using var doc = JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            teams = new[] { new { id, name, clubName = club, abbreviation = "ABC", sport = new { id = 1 } } },
        }));
        teams.AddSeason(season, doc.RootElement);
    }
}
