using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using KnowBall.Application.Games;
using KnowBall.Application.Games.BackOfTheCard;
using KnowBall.Application.Games.CareerPath;
using KnowBall.Application.Games.ScoutingReport;
using KnowBall.Application.Text;
using KnowBall.Domain;
using KnowBall.Infrastructure.Persistence;

namespace KnowBall.UnitTests;

/// <summary>
/// A small league for the game tests: a few teams (one of them defunct), players with every
/// clue filled in, and the engine wired up the way the API wires it.
/// </summary>
public sealed class GameWorld : IDisposable
{
    /// <summary>10:00 in New York on 13 October 2026.</summary>
    public static readonly DateTimeOffset Start = new(2026, 10, 13, 14, 0, 0, TimeSpan.Zero);
    public static readonly DateOnly Today = new(2026, 10, 13);

    public TestDb Db { get; } = new();
    public FakeTimeProvider Clock { get; } = new(Start);
    public League League { get; }
    public League Nfl { get; }
    public League Mlb { get; }
    public League Nhl { get; }
    public Dictionary<string, Team> Teams { get; } = [];
    public Dictionary<string, Player> Players { get; } = [];

    public GameWorld()
    {
        using var ctx = Db.NewContext();
        League = new League { Code = "nba", Name = "NBA", Sport = "Basketball" };
        ctx.Leagues.Add(League);

        Team T(string abbr, string city, string name, string conference, string division) =>
            Teams[abbr] = new Team { League = League, ExternalId = abbr, Abbreviation = abbr, City = city, Name = name, Conference = conference, Division = division, LogoUrl = $"https://logos/{abbr}.svg" };

        T("BOS", "Boston", "Celtics", "East", "Atlantic");
        T("NYK", "New York", "Knicks", "East", "Atlantic");
        T("DEN", "Denver", "Nuggets", "West", "Northwest");
        T("OKC", "Oklahoma City", "Thunder", "West", "Northwest");
        T("MIA", "Miami", "Heat", "East", "Southeast");
        T("GSW", "Golden State", "Warriors", "West", "Pacific");
        Teams["SEA"] = new Team { League = League, ExternalId = "bref-SEA", Abbreviation = "SEA", City = "Seattle", Name = "SuperSonics", Franchise = Teams["OKC"], ActiveFrom = 1967, ActiveTo = 2007 };
        ctx.Teams.AddRange(Teams.Values);

        AddPlayer("Jayson Tatum", "BOS", "F-G", 80, "1998-03-03", "0", 60, [("BOS", 2017, null)]);
        AddPlayer("Jalen Brunson", "NYK", "G", 74, "1996-08-31", "11", 55, [("NYK", 2022, null)]);
        AddPlayer("Nikola Jokić", "DEN", "C", 83, "1995-02-19", "15", 95, [("DEN", 2015, null)]);
        AddPlayer("Jaylen Brown", "BOS", "G-F", 78, "1996-10-24", "7", 50, [("BOS", 2016, null)]);
        // Two players who took the same road: Seattle/Oklahoma City, then Golden State, then Miami.
        AddPlayer("Kevin Durant", "MIA", "F-G", 83, "1988-09-29", "35", 99, [("SEA", 2007, 2007), ("OKC", 2008, 2015), ("GSW", 2016, 2018), ("MIA", 2019, null)], college: "Texas", draft: (2007, 2));
        AddPlayer("Same Road", null, "G", 75, "1985-05-05", null, 30, [("OKC", 2010, 2012), ("GSW", 2013, 2014), ("MIA", 2015, 2016)], active: false, country: "France");
        AddPlayer("Other Road", null, "C", 84, "1980-01-01", null, 40, [("DEN", 2001, 2004), ("NYK", 2005, 2008), ("MIA", 2009, 2010)], active: false);
        AddPlayer("One Stop", null, "G", 73, "1975-01-01", null, 80, [("BOS", 1996, 2008)], active: false);

        // Season lines for the card game. Durant's 2019 season was split by a trade, so its combined row has no team.
        AddSeasons("Kevin Durant",
            (2007, "SEA", 80, 20.3, 4.4, 2.4), (2008, "OKC", 74, 25.3, 6.5, 2.8), (2013, "OKC", 81, 32.0, 7.4, 5.5),
            (2016, "GSW", 62, 25.1, 8.3, 4.8), (2019, null, 60, 26.0, 7.0, 5.0), (2020, "MIA", 70, 27.0, 7.1, 5.6));
        Players["Kevin Durant"].SeasonStats.AddRange(
        [
            new PlayerSeasonStat { Season = 2019, Team = Teams["GSW"], IsSeasonTotal = false, Games = 30, PointsPerGame = 25.0 },
            new PlayerSeasonStat { Season = 2019, Team = Teams["MIA"], IsSeasonTotal = false, Games = 30, PointsPerGame = 27.0 },
        ]);
        Players["Kevin Durant"].Awards.AddRange(
        [
            new Award { Season = 2007, Type = "ROY" },
            new Award { Season = 2013, Type = "MVP" },
            new Award { Season = 2013, Type = "AllStar" },
            new Award { Season = 2016, Type = "AllStar" },
            new Award { Season = 2016, Type = "AllNBA1" },
        ]);
        AddSeasons("Nikola Jokić",
            (2015, "DEN", 80, 10.0, 7.0, 2.4), (2016, "DEN", 73, 16.7, 9.8, 4.9), (2017, "DEN", 75, 18.5, 10.7, 6.1),
            (2018, "DEN", 80, 20.1, 10.8, 7.3), (2019, "DEN", 73, 19.9, 9.7, 7.0));
        AddSeasons("One Stop",
            (1996, "BOS", 82, 12.0, 3.0, 5.0), (1997, "BOS", 82, 14.0, 3.1, 6.0), (1998, "BOS", 50, 15.0, 3.2, 6.5),
            (1999, "BOS", 82, 16.0, 3.3, 7.0), (2000, "BOS", 82, 13.0, 3.0, 6.0));
        // Too few seasons to make a card.
        AddSeasons("Same Road", (2010, "OKC", 60, 8.0, 2.0, 3.0), (2013, "GSW", 50, 9.0, 2.0, 3.0), (2015, "MIA", 40, 7.0, 2.0, 2.0));

        // A small NFL: two divisions in each conference, and the Raiders' Oakland years filed under Las Vegas.
        Nfl = new League { Code = "nfl", Name = "NFL", Sport = "Football" };
        ctx.Leagues.Add(Nfl);
        Team F(string abbr, string city, string name, string conference, string division) =>
            Teams["nfl-" + abbr] = new Team { League = Nfl, ExternalId = abbr, Abbreviation = abbr, City = city, Name = name, Conference = conference, Division = division };
        F("KC", "Kansas City", "Chiefs", "AFC", "AFC West");
        F("LV", "Las Vegas", "Raiders", "AFC", "AFC West");
        F("BUF", "Buffalo", "Bills", "AFC", "AFC East");
        F("NE", "New England", "Patriots", "AFC", "AFC East");
        F("PHI", "Philadelphia", "Eagles", "NFC", "NFC East");
        F("GB", "Green Bay", "Packers", "NFC", "NFC North");
        Teams["nfl-OAK"] = new Team { League = Nfl, ExternalId = "OAK", Abbreviation = "OAK", City = "Oakland", Name = "Raiders", Franchise = Teams["nfl-LV"], ActiveFrom = 1995, ActiveTo = 2019 };
        ctx.Teams.AddRange(Teams.Values.Where(t => t.League == Nfl));

        AddPlayer("Pat Thrower", "nfl-KC", "QB", 74, "1995-09-17", "15", 99, [("nfl-KC", 2017, null)], league: Nfl, draft: (2017, 10));
        AddPlayer("Josh Rifle", "nfl-BUF", "QB", 77, "1996-05-21", "17", 90, [("nfl-BUF", 2018, null)], league: Nfl);
        AddPlayer("Cee Back", "nfl-PHI", "CB", 72, "1998-01-01", "21", 70, [("nfl-PHI", 2020, null)], league: Nfl);
        AddPlayer("Sam Safety", "nfl-GB", "S", 73, "1997-02-02", "24", 60, [("nfl-GB", 2019, null)], league: Nfl);
        AddPlayer("Kenny Kicker", "nfl-NE", "K", 72, "1990-03-03", "3", 100, [("nfl-NE", 2012, null)], league: Nfl);
        // Career Path: one road from 2005 on, one that starts before the NFL record does, and a kicker's.
        AddPlayer("Road Warrior", null, "WR", 73, "1983-04-04", null, 80,
            [("nfl-OAK", 2005, 2008), ("nfl-NE", 2009, 2011), ("nfl-PHI", 2012, 2014)], active: false, league: Nfl, college: "USC", draft: (2005, 7));
        AddPlayer("Old Timer", null, "WR", 72, "1963-05-05", null, 95,
            [("nfl-KC", 1985, 1994), ("nfl-GB", 1995, 1999), ("nfl-NE", 2000, 2000)], active: false, league: Nfl);
        AddPlayer("Boot Leg", null, "K", 71, "1980-06-06", null, 100,
            [("nfl-KC", 2003, 2006), ("nfl-GB", 2007, 2010), ("nfl-NE", 2011, 2015)], active: false, league: Nfl);

        // Back of the Card: season totals for the careers it can print, and a kicker's and a short career's it cannot.
        AddFootballSeasons("Pat Thrower", "nfl-KC", (2017, 1, """{"cmp":22,"att":35,"pyd":284,"ptd":0,"int":1}"""),
            (2018, 16, """{"cmp":383,"att":580,"pyd":5097,"ptd":50,"int":12,"car":60,"ryd":272,"rtd":2}"""),
            (2019, 14, """{"cmp":319,"att":484,"pyd":4031,"ptd":26,"int":5}"""),
            (2020, 15, """{"cmp":390,"att":588,"pyd":4740,"ptd":38,"int":6}"""),
            (2021, 17, "{}"));
        Players["Pat Thrower"].Awards.Add(new Award { Season = 2018, Type = "MVP" });
        Players["Pat Thrower"].Awards.Add(new Award { Season = 2018, Type = "AllPro1" });
        Players["Pat Thrower"].Awards.Add(new Award { Season = 2019, Type = "SBMVP" });
        Players["Pat Thrower"].Awards.Add(new Award { Season = 2019, Type = "ProBowl" });
        Players["Pat Thrower"].Awards.Add(new Award { Season = 2020, Type = "ProBowl" });
        AddFootballSeasons("Road Warrior", "nfl-OAK", (2005, 16, """{"rec":60,"wyd":800,"wtd":5}"""), (2006, 16, """{"rec":70,"wyd":1000,"wtd":8}"""),
            (2007, 15, """{"rec":65,"wyd":900,"wtd":6}"""), (2008, 16, """{"rec":55,"wyd":700,"wtd":4}"""));
        AddFootballSeasons("Road Warrior", "nfl-NE", (2009, 12, """{"rec":40,"wyd":500,"wtd":3}"""));
        AddFootballSeasons("Cee Back", "nfl-PHI", (2020, 16, """{"tkl":60,"dint":3}"""), (2021, 16, """{"tkl":55}"""),
            (2022, 17, """{"tkl":70,"sk":1.5,"ff":1}"""), (2023, 17, """{"tkl":50,"dint":2}"""));
        AddFootballSeasons("Kenny Kicker", "nfl-NE", (2012, 16, "{}"), (2013, 16, "{}"), (2014, 16, "{}"), (2015, 16, "{}"), (2016, 16, "{}"));

        // A small MLB: two divisions in each league, and the Expos filed under the Nationals.
        Mlb = new League { Code = "mlb", Name = "MLB", Sport = "Baseball" };
        ctx.Leagues.Add(Mlb);
        Team B(string abbr, string city, string name, string league, string division) =>
            Teams["mlb-" + abbr] = new Team { League = Mlb, ExternalId = abbr, Abbreviation = abbr, City = city, Name = name, Conference = league, Division = division };
        B("NYY", "New York", "Yankees", "AL", "AL East");
        B("BOS", "Boston", "Red Sox", "AL", "AL East");
        B("LAD", "Los Angeles", "Dodgers", "NL", "NL West");
        B("SF", "San Francisco", "Giants", "NL", "NL West");
        B("WSH", "Washington", "Nationals", "NL", "NL East");
        Teams["mlb-MON"] = new Team { League = Mlb, ExternalId = "120-1969", Abbreviation = "MON", City = "Montreal", Name = "Expos", Franchise = Teams["mlb-WSH"], ActiveFrom = 1969, ActiveTo = 2004 };
        ctx.Teams.AddRange(Teams.Values.Where(t => t.League == Mlb));

        AddPlayer("Ace Starter", "mlb-NYY", "SP", 77, "1992-06-15", "45", 95, [("mlb-NYY", 2019, null)], league: Mlb);
        AddPlayer("Big Bopper", "mlb-LAD", "1B", 75, "1994-04-04", "5", 85, [("mlb-LAD", 2018, null)], league: Mlb);
        AddPlayer("Short Stop", "mlb-BOS", "SS", 72, "1999-09-09", "2", 70, [("mlb-BOS", 2021, null)], league: Mlb);
        AddPlayer("Shut Down", "mlb-SF", "RP", 76, "1993-03-03", "38", 60, [("mlb-SF", 2020, null)], league: Mlb);
        // Career Path: a road through Montreal, by a player who went to no college.
        AddPlayer("Journey Man", null, "CF", 73, "1975-07-07", null, 75,
            [("mlb-MON", 1996, 1999), ("mlb-BOS", 2000, 2003), ("mlb-LAD", 2004, 2004)], active: false, league: Mlb,
            country: "Dominican Republic", birthPlace: "Santo Domingo, Dominican Republic");

        // Back of the Card: a starter's pitching lines and a slugger's hitting lines, five seasons each.
        AddFootballSeasons("Ace Starter", "mlb-NYY",
            (2019, 30, """{"gs":30,"w":12,"l":9,"outs":540,"er":70,"k":180}"""), (2020, 12, """{"gs":12,"w":5,"l":3,"outs":210,"er":20,"k":80}"""),
            (2021, 32, """{"gs":32,"w":18,"l":5,"outs":630,"er":49,"k":250}"""), (2022, 31, """{"gs":31,"w":14,"l":8,"outs":580,"er":64,"k":220}"""),
            (2023, 30, """{"gs":30,"w":11,"l":10,"outs":530,"er":80,"k":190}"""));
        Players["Ace Starter"].Awards.Add(new Award { Season = 2021, Type = "CyYoung" });
        Players["Ace Starter"].Awards.Add(new Award { Season = 2021, Type = "AllStar" });
        Players["Ace Starter"].Awards.Add(new Award { Season = 2022, Type = "AllStar" });
        AddFootballSeasons("Big Bopper", "mlb-LAD",
            (2018, 140, """{"ab":500,"h":140,"hr":30,"rbi":95}"""), (2019, 150, """{"ab":560,"h":170,"hr":40,"rbi":110}"""),
            (2020, 55, """{"ab":200,"h":50,"hr":12,"rbi":35}"""), (2021, 155, """{"ab":580,"h":180,"hr":45,"rbi":120}"""),
            (2022, 150, """{"ab":550,"h":160,"hr":35,"rbi":100}"""));
        Players["Big Bopper"].Awards.Add(new Award { Season = 2021, Type = "MVP" });
        Players["Big Bopper"].Awards.Add(new Award { Season = 2021, Type = "SilverSlugger" });
        Players["Big Bopper"].Awards.Add(new Award { Season = 2019, Type = "SilverSlugger" });
        Players["Big Bopper"].Awards.Add(new Award { Season = 2022, Type = "GoldGlove" });

        // A small NHL: two conferences, and the Nordiques filed under the Avalanche they became.
        Nhl = new League { Code = "nhl", Name = "NHL", Sport = "Hockey" };
        ctx.Leagues.Add(Nhl);
        Team H(string abbr, string city, string name, string conference, string division) =>
            Teams["nhl-" + abbr] = new Team { League = Nhl, ExternalId = abbr, Abbreviation = abbr, City = city, Name = name, Conference = conference, Division = division };
        H("TOR", "Toronto", "Maple Leafs", "Eastern", "Atlantic");
        H("BOS", "Boston", "Bruins", "Eastern", "Atlantic");
        H("EDM", "Edmonton", "Oilers", "Western", "Pacific");
        H("COL", "Colorado", "Avalanche", "Western", "Central");
        Teams["nhl-QUE"] = new Team { League = Nhl, ExternalId = "QUE", Abbreviation = "QUE", City = "Quebec", Name = "Nordiques", Franchise = Teams["nhl-COL"], ActiveFrom = 1979, ActiveTo = 1994 };
        ctx.Teams.AddRange(Teams.Values.Where(t => t.League == Nhl));

        AddPlayer("Center Ice", "nhl-TOR", "C", 73, "1997-09-17", "34", 95, [("nhl-TOR", 2016, null)], league: Nhl, country: "USA", draft: (2016, 1));
        AddPlayer("Left Winger", "nhl-BOS", "LW", 72, "1996-05-21", "63", 80, [("nhl-BOS", 2014, null)], league: Nhl, country: "Canada");
        AddPlayer("Blue Liner", "nhl-EDM", "D", 75, "1998-01-01", "2", 70, [("nhl-EDM", 2018, null)], league: Nhl, country: "Sweden");
        AddPlayer("Net Minder", "nhl-COL", "G", 76, "1994-02-02", "31", 60, [("nhl-COL", 2017, null)], league: Nhl, country: "Finland");
        // Career Path: one road from Quebec on, and one that begins before the NHL record does.
        AddPlayer("Road Tripper", null, "RW", 72, "1971-04-04", null, 85,
            [("nhl-QUE", 1990, 1994), ("nhl-COL", 1995, 1997), ("nhl-TOR", 1998, 2001), ("nhl-BOS", 2002, 2004), ("nhl-EDM", 2005, 2006)],
            active: false, league: Nhl, college: "Boston University", country: "Sweden", draft: (1989, 4));
        AddPlayer("Pre Merger", null, "C", 70, "1956-05-05", null, 99,
            [("nhl-TOR", 1975, 1985), ("nhl-BOS", 1986, 1990), ("nhl-EDM", 1991, 1991)], active: false, league: Nhl);
        // Back of the Card: a skater's and a goalie's totals, and five seasons of a career that began before the record.
        AddFootballSeasons("Road Tripper", "nhl-QUE", (1990, 80, """{"g":30,"a":40,"pts":70,"pm":5}"""), (1991, 78, """{"g":35,"a":45,"pts":80,"pm":-3}"""),
            (1992, 82, """{"g":40,"a":50,"pts":90,"pm":12}"""), (1993, 70, """{"g":25,"a":30,"pts":55,"pm":0}"""));
        AddFootballSeasons("Road Tripper", "nhl-COL", (1995, 81, """{"g":28,"a":35,"pts":63,"pm":20}"""));
        Players["Road Tripper"].Awards.Add(new Award { Season = 1992, Type = "ArtRoss" });
        Players["Road Tripper"].Awards.Add(new Award { Season = 1995, Type = "StanleyCup" });
        AddFootballSeasons("Net Minder", "nhl-COL", (2017, 60, """{"gs":60,"w":35,"l":20,"otl":5,"gaa":2.4,"svp":0.92,"so":5}"""),
            (2018, 50, """{"gs":40,"w":20,"l":15,"otl":5,"gaa":2.9,"svp":0.905,"so":2}"""), (2019, 55, """{"gs":55,"w":30,"gaa":2.5,"svp":0.915,"so":3}"""),
            (2020, 40, """{"gs":40,"w":25,"gaa":2.2,"svp":0.925,"so":4}"""), (2021, 45, """{"gs":45,"w":22,"gaa":2.7,"svp":0.91,"so":1}"""));
        Players["Net Minder"].Awards.Add(new Award { Season = 2020, Type = "Vezina" });
        foreach (var season in new[] { 1979, 1980, 1981, 1982, 1983 })
            AddFootballSeasons("Pre Merger", "nhl-TOR", (season, 80, """{"g":50,"a":50,"pts":100,"pm":30}"""));

        ctx.Players.AddRange(Players.Values);
        ctx.SaveChanges();
    }

    private void AddFootballSeasons(string name, string team, params (int Season, int Games, string Stats)[] lines)
    {
        foreach (var (season, games, stats) in lines)
        {
            Players[name].SeasonStats.Add(new PlayerSeasonStat
            {
                Season = season, Team = Teams[team], IsSeasonTotal = true, Games = games, StatsJson = stats,
            });
        }
    }

    private void AddSeasons(string name, params (int Season, string? Team, int Games, double Points, double Rebounds, double Assists)[] lines)
    {
        foreach (var (season, team, games, points, rebounds, assists) in lines)
        {
            Players[name].SeasonStats.Add(new PlayerSeasonStat
            {
                Season = season,
                Team = team is null ? null : Teams[team],
                IsSeasonTotal = true,
                Games = games,
                PointsPerGame = points,
                ReboundsPerGame = rebounds,
                AssistsPerGame = assists,
            });
        }
    }

    private void AddPlayer(
        string name, string? team, string position, int height, string born, string? number, double popularity,
        (string Team, int Start, int? End)[] stints, bool active = true, string? college = null, string? country = null, (int Year, int Pick)? draft = null,
        League? league = null, string? birthPlace = null)
    {
        var space = name.IndexOf(' ');
        var player = new Player
        {
            League = league ?? League,
            ExternalId = NameNormalizer.Normalize(name).Replace(' ', '-'),
            FirstName = name[..space],
            LastName = name[(space + 1)..],
            FullName = name,
            NormalizedName = NameNormalizer.Normalize(name),
            CurrentTeam = team is null ? null : Teams[team],
            Position = position,
            HeightInches = height,
            BirthDate = DateOnly.Parse(born),
            JerseyNumber = number,
            Popularity = popularity,
            IsActive = active,
            College = college,
            Country = country,
            BirthPlace = birthPlace,
            DraftYear = draft?.Year,
            DraftNumber = draft?.Pick,
            FromYear = stints[0].Start,
            ToYear = active ? 2025 : stints[^1].End,
            HeadshotUrl = $"https://heads/{NameNormalizer.Normalize(name).Replace(' ', '-')}.png",
        };
        for (var i = 0; i < stints.Length; i++)
        {
            var (abbr, start, end) = stints[i];
            player.Stints.Add(new PlayerTeamStint { Team = Teams[abbr], StartSeason = start, EndSeason = end, Seasons = (end ?? 2025) - start + 1, Order = i + 1 });
        }
        Players[name] = player;
    }

    public int Id(string name) => Players[name].Id;

    /// <summary>The engine over a fresh context, like one web request. <paramref name="seed"/> makes puzzle choice repeatable.</summary>
    /// <param name="leagues">The live editions, as <c>Games:Leagues</c> would set them.</param>
    public Engine NewEngine(int seed = 1, string leagues = "nba")
    {
        var ctx = Db.NewContext();
        var calendar = new PuzzleCalendar(Clock);
        var registry = new GameRegistry([new ScoutingReportGame(ctx), new CareerPathGame(ctx), new BackOfTheCardGame(ctx)],
            Microsoft.Extensions.Options.Options.Create(new GameLeagueOptions { Leagues = leagues }));
        var scheduler = new PuzzleScheduler(ctx, calendar, Clock, NullLogger<PuzzleScheduler>.Instance) { Random = new Random(seed) };
        var service = new GameService(ctx, registry, scheduler, calendar, Clock);
        return new Engine(ctx, registry, scheduler, service, calendar);
    }

    public void Dispose() => Db.Dispose();

    public sealed record Engine(
        TriviaDbContext Db, GameRegistry Games, PuzzleScheduler Scheduler, GameService Service, PuzzleCalendar Calendar) : IDisposable
    {
        public void Dispose() => Db.Dispose();
    }
}
