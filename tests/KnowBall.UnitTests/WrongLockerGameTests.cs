using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using KnowBall.Application.Games;
using KnowBall.Application.Games.WrongLocker;
using KnowBall.Application.Import;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

public class WrongLockerGameTests : IDisposable
{
    private const string Me = "player-one-1234";
    private const string Slug = WrongLockerGame.GameSlug;
    private static readonly string[] Colleges = ["Duke", "Kentucky", "UCLA", "Kansas", "Michigan", "Arizona", "Texas"];
    private static readonly string[] AwardTypesInPlay = [AwardTypes.Mvp, AwardTypes.Rookie, AwardTypes.DefensivePlayer, AwardTypes.SixthMan];

    private readonly TestDb _db = new();
    private readonly FakeTimeProvider _clock = new(GameWorld.Start);
    private readonly Dictionary<string, int> _ids = [];
    private int _seattle;
    private int _okc;

    /// <summary>
    /// A made-up league of 90 players whose schools, draft classes, teams and awards overlap in a regular pattern,
    /// so there are plenty of rooms to build and plenty of near misses for the clarity check to throw out.
    /// </summary>
    public WrongLockerGameTests()
    {
        using var ctx = _db.NewContext();
        var (nba, teams) = AddLeague(ctx, "nba", "NBA", AwardTypesInPlay);
        var sea = new Team { League = nba, ExternalId = "SEA", Abbreviation = "SEA", City = "Seattle", Name = "SuperSonics", Franchise = teams[3] };
        ctx.Teams.Add(sea);

        // A famous Celtic whose one stint joins two spells across a long gap: its range proves no single season.
        ctx.Players.Add(new Player
        {
            League = nba, ExternalId = "gap", FullName = "Gap Years", NormalizedName = "gap years", College = "Villanova", DraftYear = 1993, Popularity = 500,
            Stints = [new PlayerTeamStint { Team = teams[0], StartSeason = 1995, EndSeason = 2014, Seasons = 2 }],
        });

        // Two players for the franchise rule: one with the Sonics only, and a Thunder great.
        ctx.Players.Add(new Player
        {
            League = nba, ExternalId = "sonic", FullName = "Sonic Only", NormalizedName = "sonic only", College = "Gonzaga", DraftYear = 1990, Popularity = 1,
            Stints = [new PlayerTeamStint { Team = sea, StartSeason = 1990, EndSeason = 1994, Seasons = 5 }],
        });
        ctx.SaveChanges();
        foreach (var p in ctx.Players) _ids[p.FullName] = p.Id;
        _seattle = sea.Id;
        _okc = teams[3].Id;
    }

    /// <summary>A made-up league of 90 players and five teams; names are prefixed by league so each league's are its own.</summary>
    private static (League League, List<Team> Teams) AddLeague(Infrastructure.Persistence.TriviaDbContext ctx, string code, string name, string[] awards)
    {
        var league = new League { Code = code, Name = name, Sport = name };
        var prefix = code == "nba" ? "" : name + " ";
        var teams = new[] { ("BOS", "Boston", "Celtics"), ("NYK", "New York", "Knicks"), ("DEN", "Denver", "Nuggets"), ("OKC", "Oklahoma City", "Thunder"), ("MIA", "Miami", "Heat") }
            .Select(t => new Team { League = league, ExternalId = t.Item1, Abbreviation = t.Item1, City = t.Item2, Name = t.Item3, LogoUrl = $"https://logos/{code}/{t.Item1}.svg" })
            .ToList();
        ctx.Teams.AddRange(teams);

        for (var i = 0; i < 90; i++)
        {
            var full = $"{prefix}Player {i:00}";
            var team = teams[i % teams.Count];
            var start = 1995 + (i * 3) % 20;
            var player = new Player
            {
                League = league, ExternalId = $"p{i}", FirstName = "Player", LastName = $"{i:00}", FullName = full, NormalizedName = full.ToLowerInvariant(),
                // Every ninth player went straight from high school, so his school is not on record.
                College = i % 9 == 4 ? null : Colleges[i % Colleges.Length],
                DraftYear = i % 11 == 5 ? null : 1994 + (i * 5) % 13,
                FromYear = start, ToYear = start + 4, Popularity = 100 - i, HeadshotUrl = $"https://heads/{code}/{i}.png",
            };
            player.Stints.Add(new PlayerTeamStint { Team = team, StartSeason = start, EndSeason = start + 4, Seasons = 5, Order = 0 });
            if (i % 8 == 0) player.Awards.Add(new Award { Season = start + 2, Type = awards[(i / 8) % awards.Length] });
            if (i % 6 == 0) player.Awards.Add(new Award { Season = start + 1, Type = AwardTypes.AllStar });
            ctx.Players.Add(player);
        }
        return (league, teams);
    }

    public void Dispose() => _db.Dispose();

    [Theory]
    [InlineData("college:boston univ.", "Boston Univ.", "All three went to Boston University.")]
    [InlineData("college:univ. of michigan", "Univ. of Michigan", "All three went to the University of Michigan.")]
    [InlineData("college:duke", "Duke", "All three went to Duke.")]
    public void A_school_reads_as_a_sentence(string link, string label, string expected) =>
        Assert.Equal(expected, WrongLockerGame.Describe(link, label));

    [Theory]
    [InlineData("Miami", "Miami (FL)", true)]
    [InlineData("St. John's (NY)", "st. john's", true)]
    [InlineData("Miami (OH)", "Miami (FL)", true)]
    [InlineData("Duke", "Duquesne", false)]
    public void Schools_that_differ_only_by_a_bracket_may_be_one_school(string a, string b, bool same) =>
        Assert.Equal(same, WrongLockerGame.SchoolStem(a) == WrongLockerGame.SchoolStem(b));

    /// <summary>
    /// The NFL's record lists every school a transfer went to. A man who left Duke for Kentucky went to both: he may
    /// stand with either school's players and is never the odd one out among them.
    /// </summary>
    [Fact]
    public async Task A_transfer_belongs_to_every_school_he_went_to()
    {
        var transfers = new HashSet<int>();
        using (var ctx = _db.NewContext())
        {
            var players = ctx.Players.Where(p => p.College != null).OrderBy(p => p.Id).ToList();
            // Half the league finished at a school nobody else went to, after starting at one of the seven.
            foreach (var (p, i) in players.Select((p, i) => (p, i)))
            {
                if (i % 2 == 0) continue;
                p.College = $"Tech {i}; {p.College}";
                transfers.Add(p.Id);
            }
            ctx.SaveChanges();
        }
        using var db = _db.NewContext();
        var schools = db.Players.ToDictionary(p => p.Id, p => (p.College ?? "").Split("; "));

        var (rooms, grouped) = (0, 0);
        for (var seed = 1; seed <= 40; seed++)
        {
            var generated = await new WrongLockerGame(db).GenerateAsync(new GenerationContext(db.Leagues.Single(l => l.Code == "nba"), new DateOnly(2026, 10, 13), new HashSet<int>(), new Random(seed)), default);
            var payload = JsonNode.Parse(generated!.PayloadJson)!["rounds"]!.AsArray();
            var answers = JsonNode.Parse(generated.SecretJson)!["rounds"]!.AsArray();
            for (var r = 0; r < answers.Count; r++)
            {
                if (answers[r]!["kind"]!.GetValue<string>() != "college") continue;
                rooms++;
                var link = answers[r]!["link"]!.GetValue<string>();
                var school = link["All three went to ".Length..^1];
                var odd = answers[r]!["odd"]!["id"]!.GetValue<int>();
                Assert.DoesNotContain(school, schools[odd]);
                foreach (var id in payload[r]!["players"]!.AsArray().Select(p => p!["id"]!.GetValue<int>()).Where(id => id != odd))
                {
                    Assert.Contains(school, schools[id]);
                    if (transfers.Contains(id)) grouped++;
                }
            }
        }
        Assert.True(rooms > 0 && grouped > 0, $"{rooms} school rooms, {grouped} transfers in them");
    }

    private (GameService Service, PuzzleScheduler Scheduler, Infrastructure.Persistence.TriviaDbContext Ctx) Engine(int seed = 1)
    {
        var ctx = _db.NewContext();
        var calendar = new PuzzleCalendar(_clock);
        var registry = new GameRegistry([new WrongLockerGame(ctx)], Microsoft.Extensions.Options.Options.Create(new GameLeagueOptions { Leagues = "nba,nfl,mlb,nhl" }));
        var scheduler = new PuzzleScheduler(ctx, calendar, _clock, NullLogger<PuzzleScheduler>.Instance) { Random = new Random(seed) };
        return (new GameService(ctx, registry, scheduler, calendar, _clock), scheduler, ctx);
    }

    private async Task<(GameState State, LockerSecret Secret)> Today(int seed = 1, string? league = null)
    {
        var (service, _, ctx) = Engine(seed);
        var outcome = await service.GetDailyAsync(Slug, Me, default, league);
        Assert.True(outcome.Ok, outcome.Error);
        var puzzle = await ctx.Puzzles.SingleAsync(p => p.Id == outcome.Result!.PuzzleId);
        return (outcome.Result!, System.Text.Json.JsonSerializer.Deserialize<LockerSecret>(puzzle.SecretJson, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))!);
    }

    private async Task<GameState> Tap(int puzzleId, int playerId)
    {
        var outcome = await Engine().Service.GuessAsync(Slug, puzzleId, playerId, Me, default);
        Assert.True(outcome.Ok, outcome.Error);
        return outcome.Result!;
    }

    private static List<List<int>> Rooms(GameState state) =>
        state.Payload["rounds"]!.AsArray().Select(r => r!["players"]!.AsArray().Select(p => p!["id"]!.GetValue<int>()).ToList()).ToList();

    [Fact]
    public async Task A_day_is_five_rooms_of_four_different_players_with_no_answer_in_sight()
    {
        var (state, secret) = await Today();
        var rooms = Rooms(state);

        Assert.Equal(WrongLockerGame.RoundCount, rooms.Count);
        Assert.All(rooms, r => Assert.Equal(4, r.Count));
        Assert.Equal(20, rooms.SelectMany(r => r).Distinct().Count());
        for (var i = 0; i < rooms.Count; i++) Assert.Contains(secret.Rounds[i].Odd.Id, rooms[i]);

        Assert.Equal(3, state.MaxGuesses);
        Assert.Null(state.Answer);
        Assert.Null(state.Clues);
        var visible = state.Payload.ToJsonString();
        Assert.DoesNotContain("All three", visible);
        Assert.DoesNotContain("college", visible);
        Assert.DoesNotContain("Duke", visible);
        Assert.True(secret.Rounds.GroupBy(r => r.Kind).All(g => g.Count() <= WrongLockerGame.MaxRoundsPerKind));
        Assert.True(secret.Rounds.Select(r => r.Kind).Distinct().Count() >= 3);
    }

    [Fact]
    public async Task Every_room_is_proved_from_the_records()
    {
        for (var seed = 1; seed <= 12; seed++)
        {
            var (state, secret) = await Today(seed);
            var rooms = Rooms(state);
            using var ctx = _db.NewContext();
            for (var i = 0; i < rooms.Count; i++)
            {
                var round = secret.Rounds[i];
                var three = await ctx.Players.Include(p => p.Stints).ThenInclude(s => s.Team).Include(p => p.Awards)
                    .Where(p => rooms[i].Contains(p.Id) && p.Id != round.Odd.Id).ToListAsync();
                var odd = await ctx.Players.Include(p => p.Stints).ThenInclude(s => s.Team).Include(p => p.Awards).SingleAsync(p => p.Id == round.Odd.Id);
                var value = round.Key[(round.Key.IndexOf(':') + 1)..];
                switch (round.Kind)
                {
                    case LockerKinds.College:
                        Assert.All(three, p => Assert.Equal(value, p.College!.ToLowerInvariant()));
                        Assert.NotNull(odd.College);
                        Assert.NotEqual(value, odd.College!.ToLowerInvariant());
                        Assert.Equal($"All three went to {three[0].College}.", round.Link);
                        Assert.Null(round.Logo);
                        break;
                    case LockerKinds.Draft:
                        Assert.All(three, p => Assert.Equal(int.Parse(value), p.DraftYear));
                        Assert.NotNull(odd.DraftYear);
                        Assert.NotEqual(int.Parse(value), odd.DraftYear);
                        break;
                    case LockerKinds.Season:
                        var parts = value.Split(':').Select(int.Parse).ToArray();
                        bool Played(Player p, int team, int season) => p.Stints.Any(s => s.TeamId == team && s.StartSeason <= season && s.EndSeason >= season && s.EndSeason - s.StartSeason + 1 <= s.Seasons);
                        Assert.All(three, p => Assert.True(Played(p, parts[0], parts[1])));
                        Assert.DoesNotContain(odd.Stints, s => s.TeamId == parts[0]);
                        Assert.StartsWith("All three played for the ", round.Link);
                        // A basketball season is written as the other games write it: 2021–22, with an en dash.
                        Assert.Matches($@"^All three played for the {parts[1]}–{(parts[1] + 1) % 100:00} ", round.Link);
                        Assert.Equal((await ctx.Teams.SingleAsync(t => t.Id == parts[0])).LogoUrl, round.Logo);
                        break;
                    case LockerKinds.Award:
                        Assert.All(three, p => Assert.Contains(p.Awards, a => a.Type == value));
                        Assert.DoesNotContain(odd.Awards, a => a.Type == value);
                        break;
                }
            }
        }
    }

    [Fact]
    public void A_room_is_clear_only_when_no_other_three_share_anything()
    {
        ISet<string> S(params string[] links) => new HashSet<string>(links);
        var three = new List<ISet<string>> { S("college:duke", "draft:2003"), S("college:duke", "draft:2004"), S("college:duke", "draft:2005") };

        Assert.True(WrongLockerGame.IsClear(three, S("college:ucla", "draft:2006"), "college:duke"));
        // The odd one shares the link.
        Assert.False(WrongLockerGame.IsClear(three, S("college:duke"), "college:duke"));
        // The odd one and two of the three share a draft class, so the third could be the odd one out.
        var tangled = new List<ISet<string>> { S("college:duke", "draft:2003"), S("college:duke", "draft:2003"), S("college:duke", "draft:2005") };
        Assert.False(WrongLockerGame.IsClear(tangled, S("college:ucla", "draft:2003"), "college:duke"));
        // A softer link counts too: three All-Stars make the fourth look like the odd one.
        var stars = new List<ISet<string>> { S("college:duke", "all-star"), S("college:duke", "all-star"), S("college:duke") };
        Assert.False(WrongLockerGame.IsClear(stars, S("college:ucla", "all-star"), "college:duke"));
        // All four sharing something is no clue at all.
        var everyone = new List<ISet<string>> { S("college:duke", "all-star"), S("college:duke", "all-star"), S("college:duke", "all-star") };
        Assert.True(WrongLockerGame.IsClear(everyone, S("college:ucla", "all-star"), "college:duke"));
    }

    [Fact]
    public async Task A_right_tap_names_the_link_a_wrong_one_gives_a_hint_and_three_wrong_taps_lose()
    {
        var (state, secret) = await Today();
        var rooms = Rooms(state);

        var right = await Tap(state.PuzzleId, secret.Rounds[0].Odd.Id);
        Assert.True(right.Guesses[0].Correct);
        Assert.Equal(0, right.Guesses[0].Feedback!["round"]!.GetValue<int>());
        Assert.Equal(secret.Rounds[0].Link, right.Guesses[0].Feedback!["link"]!.GetValue<string>());

        var wrong = rooms[1].Where(id => id != secret.Rounds[1].Odd.Id).ToList();
        var missed = await Tap(state.PuzzleId, wrong[0]);
        Assert.False(missed.Guesses[1].Correct);
        Assert.Equal(1, missed.Guesses[1].Feedback!["round"]!.GetValue<int>());
        Assert.Equal(LockerKinds.Hint(secret.Rounds[1].Kind), missed.Guesses[1].Feedback!["hint"]!.GetValue<string>());
        Assert.Null(missed.Guesses[1].Feedback!["link"]);
        Assert.Equal(GameStatus.Playing, missed.Status);

        await Tap(state.PuzzleId, wrong[1]);
        var lost = await Tap(state.PuzzleId, wrong[2]);
        Assert.Equal(GameStatus.Lost, lost.Status);
        var answers = lost.Answer!["rounds"]!.AsArray();
        Assert.Equal(5, answers.Count);
        Assert.Equal(secret.Rounds[4].Odd.Id, answers[4]!["odd"]!["id"]!.GetValue<int>());
        Assert.Equal(secret.Rounds[4].Link, answers[4]!["link"]!.GetValue<string>());
    }

    [Fact]
    public async Task Finding_all_five_wins_and_scores_by_the_misses()
    {
        var (state, secret) = await Today();
        var rooms = Rooms(state);
        await Tap(state.PuzzleId, rooms[2].First(id => id != secret.Rounds[2].Odd.Id));
        GameState last = state;
        foreach (var round in secret.Rounds) last = await Tap(state.PuzzleId, round.Odd.Id);

        Assert.Equal(GameStatus.Won, last.Status);
        Assert.NotNull(last.Answer);
        var stats = (await Engine().Service.GetStatsAsync(Me, default)).Single(s => s.League == "nba");
        Assert.Equal(1, stats.Wins);
        Assert.Equal([0, 1, 0], stats.Distribution);
    }

    [Fact]
    public async Task A_player_from_outside_the_rooms_is_a_miss()
    {
        var (state, _) = await Today();
        var outsider = _ids.Values.First(id => !Rooms(state).SelectMany(r => r).Contains(id));

        var after = await Tap(state.PuzzleId, outsider);
        Assert.False(after.Guesses[0].Correct);
        Assert.True(after.Guesses[0].IsMiss);
    }

    [Fact]
    public async Task Queued_days_do_not_repeat_a_link_and_practice_works()
    {
        var (service, scheduler, ctx) = Engine(7);
        var game = new WrongLockerGame(ctx);
        Assert.Equal(6, await scheduler.FillQueueAsync(game, 6, default));
        var keys = (await ctx.Puzzles.Where(p => p.GameType == GameType.WrongLocker).ToListAsync())
            .SelectMany(p => System.Text.Json.JsonSerializer.Deserialize<LockerSecret>(p.SecretJson, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))!.Rounds)
            .Select(r => r.Key)
            .ToList();
        Assert.True(keys.Count >= 20);
        Assert.Equal(keys.Count, keys.Distinct().Count());

        var practice = await service.StartPracticeAsync(Slug, default);
        Assert.True(practice.Ok, practice.Error);
        Assert.True(practice.Result!.Practice);
    }

    [Fact]
    public async Task Practice_rounds_in_a_row_do_not_repeat_a_link()
    {
        var (service, _, ctx) = Engine(3);
        var ids = new List<int>();
        for (var i = 0; i < 4; i++)
        {
            var practice = await service.StartPracticeAsync(Slug, default);
            Assert.True(practice.Ok, practice.Error);
            ids.Add(practice.Result!.PuzzleId);
        }
        var keys = (await ctx.Puzzles.Where(p => ids.Contains(p.Id)).ToListAsync())
            .SelectMany(p => System.Text.Json.JsonSerializer.Deserialize<LockerSecret>(p.SecretJson, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web))!.Rounds)
            .Select(r => r.Key)
            .ToList();
        Assert.Equal(4 * WrongLockerGame.RoundCount, keys.Count);
        Assert.Equal(keys.Count, keys.Distinct().Count());
    }

    [Fact]
    public async Task The_odd_one_out_is_from_the_same_era_as_the_three()
    {
        using var ctx = _db.NewContext();
        var years = await ctx.Players.Where(p => p.FromYear != null && p.ToYear != null)
            .ToDictionaryAsync(p => p.Id, p => (From: p.FromYear!.Value, To: p.ToYear!.Value));
        for (var seed = 1; seed <= 12; seed++)
        {
            var (state, secret) = await Today(seed);
            var rooms = Rooms(state);
            for (var i = 0; i < rooms.Count; i++)
            {
                if (!rooms[i].All(years.ContainsKey)) continue;
                var odd = secret.Rounds[i].Odd.Id;
                var three = rooms[i].Where(id => id != odd).Select(id => years[id]).ToList();
                var middle = three.Average(y => (y.From + y.To) / 2.0);
                Assert.True(WrongLockerGame.SameEra(years[odd].From, years[odd].To, three.Min(y => y.From), three.Max(y => y.To), middle),
                    $"seed {seed} room {i}: odd {years[odd]} beside {string.Join(", ", three)}");
                Assert.True(three.Max(y => (y.From + y.To) / 2.0) - three.Min(y => (y.From + y.To) / 2.0) <= WrongLockerGame.MaxTrioSpread);
            }
            ctx.Puzzles.RemoveRange(ctx.Puzzles);
            await ctx.SaveChangesAsync();
        }
    }

    [Theory]
    [InlineData(2000, 2010, 2001, 2012, 2006.0, true)]
    [InlineData(1975, 1984, 2001, 2012, 2006.0, false)]
    [InlineData(2005, 2015, 2001, 2012, 2006.0, true)]
    [InlineData(2012, 2024, 2001, 2012, 2006.0, false)]
    [InlineData(0, 0, 2001, 2012, 2006.0, false)]
    public void Era_compares_careers(int first, int last, int from, int to, double middle, bool expected) =>
        Assert.Equal(expected, WrongLockerGame.SameEra(first, last, from, to, middle));

    [Fact]
    public async Task A_team_link_never_has_an_odd_one_from_the_same_franchise()
    {
        for (var seed = 1; seed <= 30; seed++)
        {
            var (_, secret) = await Today(seed);
            foreach (var round in secret.Rounds.Where(r => r.Kind == LockerKinds.Season && r.Key.StartsWith($"season:{_okc}:", StringComparison.Ordinal)))
                Assert.NotEqual(_ids["Sonic Only"], round.Odd.Id);
            using var ctx = _db.NewContext();
            ctx.Puzzles.RemoveRange(ctx.Puzzles);
            await ctx.SaveChangesAsync();
        }
        Assert.NotEqual(0, _seattle);
    }

    [Theory]
    [InlineData("mlb", "MLB", new[] { AwardTypes.Mvp, AwardTypes.CyYoung, AwardTypes.Rookie, AwardTypes.WorldSeriesMvp })]
    [InlineData("nhl", "NHL", new[] { AwardTypes.Mvp, AwardTypes.Norris, AwardTypes.Vezina, AwardTypes.Selke })]
    public async Task Mlb_and_nhl_editions_build_their_own_rooms_from_their_own_players(string code, string name, string[] awards)
    {
        using (var ctx = _db.NewContext())
        {
            AddLeague(ctx, code, name, awards);
            ctx.SaveChanges();
        }
        Assert.Contains(code, new WrongLockerGame(null!).Leagues);

        for (var seed = 1; seed <= 6; seed++)
        {
            var (state, secret) = await Today(seed, code);
            Assert.Equal(code, state.League);
            using var check = _db.NewContext();
            var ids = Rooms(state).SelectMany(r => r).ToList();
            Assert.Equal(20, ids.Distinct().Count());
            Assert.All(await check.Players.Where(p => ids.Contains(p.Id)).Select(p => p.FullName).ToListAsync(), n => Assert.StartsWith(name + " ", n));
            foreach (var round in secret.Rounds.Where(r => r.Kind == LockerKinds.Season))
            {
                var season = int.Parse(round.Key.Split(':')[2]);
                // Hockey writes a season as the years it spans, as the NHL editions do; baseball by its one year.
                var written = code == "nhl" ? $"{season}–{(season + 1) % 100:00}" : $"{season}";
                Assert.StartsWith($"All three played for the {written} ", round.Link);
                Assert.StartsWith($"https://logos/{code}/", round.Logo);
            }
        }
    }

    [Theory]
    [InlineData(AwardTypes.Mvp, LeagueCodes.Nba, "MVP")]
    [InlineData(AwardTypes.Mvp, LeagueCodes.Nhl, "the Hart Trophy")]
    [InlineData(AwardTypes.SuperBowlMvp, LeagueCodes.Nfl, "Super Bowl MVP")]
    [InlineData(AwardTypes.AllStar, LeagueCodes.Nba, null)]
    [InlineData(AwardTypes.CyYoung, LeagueCodes.Mlb, "the Cy Young")]
    [InlineData(AwardTypes.TedLindsay, LeagueCodes.Nhl, "the Ted Lindsay Award")]
    [InlineData(AwardTypes.GoldGlove, LeagueCodes.Mlb, null)]
    public void Awards_have_names_in_words(string type, string league, string? expected) =>
        Assert.Equal(expected, WrongLockerGame.AwardName(type, league));
}
