using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using KnowBall.Api.Endpoints;
using KnowBall.Application;
using KnowBall.Domain;

namespace KnowBall.IntegrationTests;

/// <summary>
/// The daily games over HTTP, as the Angular app plays them, on the player history from
/// tests/fixtures/bref with the seed roster on top.
/// </summary>
[Collection(ApiCollection.Name)]
public sealed class GameApiTests(ApiFactory factory) : IAsyncLifetime
{
    public Task InitializeAsync() => factory.EnsureHistoryAsync();

    public Task DisposeAsync() => Task.CompletedTask;

    /// <summary>A browser: every request carries its own made-up player id.</summary>
    private HttpClient NewPlayer()
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Anon-Id", Guid.NewGuid().ToString());
        return client;
    }

    private static async Task<JsonElement> Json(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.IsSuccessStatusCode, $"{(int)response.StatusCode}: {body}");
        return JsonDocument.Parse(body).RootElement;
    }

    private async Task<T> Db<T>(Func<ITriviaDb, Task<T>> query)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        return await query(scope.ServiceProvider.GetRequiredService<ITriviaDb>());
    }

    private Task<Player> AnswerOf(int puzzleId) => Db(async db =>
    {
        var answerId = (await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzleId)).AnswerPlayerId;
        return await db.Players.AsNoTracking().SingleAsync(p => p.Id == answerId);
    });

    [Fact]
    public async Task A_request_without_a_player_id_is_refused()
    {
        var anonymous = factory.CreateClient();

        var response = await anonymous.GetAsync("/api/scouting-report/daily");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Contains("X-Anon-Id", (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
    }

    [Fact]
    public async Task Only_the_daily_games_answer_on_game_routes()
    {
        var client = NewPlayer();

        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/letter-jacket/daily")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/api/numbers-dont-lie/puzzles/1")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await client.GetAsync("/api/players/daily")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/players/search?q=curry")).StatusCode);
    }

    [Fact]
    public async Task Scouting_report_never_sends_the_answer_before_the_game_ends()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/scouting-report/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var answer = await AnswerOf(puzzleId);

        Assert.Equal(("scouting-report", 8, "playing"),
            (daily.GetProperty("game").GetString(), daily.GetProperty("maxGuesses").GetInt32(), daily.GetProperty("status").GetString()));
        AssertHidden(daily, answer);

        // Eight other current players: every guess is wrong.
        var wrong = await Db(db => db.Players.AsNoTracking()
            .Where(p => p.IsActive && p.Id != answer.Id).OrderBy(p => p.Id).Take(8).Select(p => p.Id).ToListAsync());

        for (var i = 0; i < wrong.Count; i++)
        {
            var state = await Json(await client.PostAsJsonAsync($"/api/scouting-report/{puzzleId}/guess", new { playerId = wrong[i] }));
            var last = i == wrong.Count - 1;

            Assert.Equal(i + 1, state.GetProperty("guesses").GetArrayLength());
            var feedback = state.GetProperty("guesses")[i].GetProperty("feedback");
            Assert.Equal(
                ["age", "conference", "division", "height", "number", "position", "team"],
                feedback.EnumerateObject().Select(p => p.Name).Order());
            Assert.All(feedback.EnumerateObject(), clue => Assert.Contains(clue.Value.GetProperty("state").GetString(), new[] { "ok", "close", "miss" }));

            if (!last)
            {
                AssertHidden(state, answer);
                AssertHidden(await Json(await client.GetAsync("/api/scouting-report/daily")), answer); // and on a reload
            }
            else
            {
                Assert.Equal("lost", state.GetProperty("status").GetString());
                Assert.Equal(answer.FullName, state.GetProperty("answer").GetProperty("name").GetString());
            }
        }

        var after = await client.PostAsJsonAsync($"/api/scouting-report/{puzzleId}/guess", new { playerId = answer.Id });
        Assert.Equal(HttpStatusCode.Conflict, after.StatusCode);
    }

    private static void AssertHidden(JsonElement state, Player answer)
    {
        Assert.Equal(JsonValueKind.Null, state.GetProperty("answer").ValueKind);
        var body = state.GetRawText();
        Assert.DoesNotContain(answer.FullName, body);
        Assert.DoesNotContain(answer.LastName, body);
        if (answer.HeadshotUrl is not null) Assert.DoesNotContain(answer.HeadshotUrl, body);
        Assert.DoesNotContain("secret", body, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Career_path_is_solved_through_the_search_box_with_retired_players()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/career-path/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var answer = await AnswerOf(puzzleId);

        var stops = daily.GetProperty("payload").GetProperty("stops");
        Assert.True(stops.GetArrayLength() >= 3);
        Assert.All(stops.EnumerateArray(), stop => Assert.False(string.IsNullOrWhiteSpace(stop.GetProperty("team").GetString())));
        Assert.Equal(4, daily.GetProperty("clues").GetProperty("hints").GetArrayLength());
        AssertHidden(daily, answer);

        // The guess box: retired players only appear when asked for.
        var retired = await Json(await client.GetAsync("/api/players/search?q=vince%20carter&includeInactive=true"));
        Assert.Equal(("Vince Carter", false, "1998–2020"),
            (retired[0].GetProperty("fullName").GetString(), retired[0].GetProperty("isActive").GetBoolean(), retired[0].GetProperty("years").GetString()));
        Assert.Equal(0, (await Json(await client.GetAsync("/api/players/search?q=vince%20carter"))).GetArrayLength());

        var found = await Json(await client.GetAsync($"/api/players/search?q={Uri.EscapeDataString(answer.FullName)}&includeInactive=true"));
        var answerId = found.EnumerateArray().First(p => p.GetProperty("fullName").GetString() == answer.FullName).GetProperty("id").GetInt32();

        var won = await Json(await client.PostAsJsonAsync($"/api/career-path/{puzzleId}/guess", new { playerId = answerId }));
        Assert.Equal("won", won.GetProperty("status").GetString());
        Assert.Equal(answer.FullName, won.GetProperty("answer").GetProperty("name").GetString());

        // The win shows up everywhere this player looks.
        var stats = (await Json(await client.GetAsync("/api/me/stats"))).EnumerateArray().Single(s => s.GetProperty("game").GetString() == "career-path" && s.GetProperty("league").GetString() == "nba");
        Assert.Equal((1, 1, 1), (stats.GetProperty("played").GetInt32(), stats.GetProperty("wins").GetInt32(), stats.GetProperty("currentStreak").GetInt32()));
        Assert.Equal(1, stats.GetProperty("distribution")[0].GetInt32());

        var today = (await Json(await client.GetAsync("/api/me/today"))).EnumerateArray().Single(t => t.GetProperty("game").GetString() == "career-path" && t.GetProperty("league").GetString() == "nba");
        Assert.Equal(("won", 1), (today.GetProperty("status").GetString(), today.GetProperty("guesses").GetInt32()));

        var archive = await Json(await client.GetAsync("/api/career-path/archive"));
        Assert.Equal((puzzleId, "won"), (archive[0].GetProperty("puzzleId").GetInt32(), archive[0].GetProperty("status").GetString()));

        var history = await Json(await client.GetAsync("/api/me/history"));
        Assert.Equal(1, history.GetArrayLength());
        Assert.Equal(("career-path", "nba", puzzleId, "won", 1), (history[0].GetProperty("game").GetString(), history[0].GetProperty("league").GetString(),
            history[0].GetProperty("puzzleId").GetInt32(), history[0].GetProperty("status").GetString(), history[0].GetProperty("guesses").GetInt32()));
        Assert.Equal(0, (await Json(await NewPlayer().GetAsync("/api/me/history"))).GetArrayLength());

        // Someone else has not played it.
        var other = (await Json(await NewPlayer().GetAsync("/api/me/today"))).EnumerateArray().Single(t => t.GetProperty("game").GetString() == "career-path" && t.GetProperty("league").GetString() == "nba");
        Assert.Equal("new", other.GetProperty("status").GetString());
    }

    [Fact]
    public async Task Back_of_the_card_uncovers_one_part_per_miss_and_names_him_only_at_the_end()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/back-of-the-card/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var answer = await AnswerOf(puzzleId);

        Assert.Equal(("back-of-the-card", 5), (daily.GetProperty("game").GetString(), daily.GetProperty("maxGuesses").GetInt32()));
        var seasons = daily.GetProperty("payload").GetProperty("seasons");
        Assert.True(seasons.GetArrayLength() >= 5);
        Assert.Equal(seasons.GetArrayLength(), daily.GetProperty("payload").GetProperty("career").GetProperty("seasons").GetInt32());
        var clues = daily.GetProperty("clues");
        Assert.All(clues.GetProperty("steps").EnumerateArray(), step => Assert.False(step.GetProperty("open").GetBoolean()));
        Assert.False(clues.TryGetProperty("teams", out _));
        AssertHidden(daily, answer);

        // A wrong guess opens the clubs, one per printed season, and still keeps the name back.
        var wrongId = await Db(db => db.Players.AsNoTracking().Where(p => p.Id != answer.Id).OrderBy(p => p.Id).Select(p => p.Id).FirstAsync());
        var missed = await Json(await client.PostAsJsonAsync($"/api/back-of-the-card/{puzzleId}/guess", new { playerId = wrongId }));
        Assert.Equal(seasons.GetArrayLength(), missed.GetProperty("clues").GetProperty("teams").GetArrayLength());
        Assert.False(missed.GetProperty("clues").TryGetProperty("stamps", out _));
        AssertHidden(missed, answer);

        var won = await Json(await client.PostAsJsonAsync($"/api/back-of-the-card/{puzzleId}/guess", new { playerId = answer.Id }));
        Assert.Equal("won", won.GetProperty("status").GetString());
        Assert.Equal(answer.FullName, won.GetProperty("answer").GetProperty("name").GetString());
        Assert.True(won.GetProperty("clues").TryGetProperty("drafted", out _));

        var archive = await Json(await client.GetAsync("/api/back-of-the-card/archive"));
        Assert.Equal((puzzleId, "won"), (archive[0].GetProperty("puzzleId").GetInt32(), archive[0].GetProperty("status").GetString()));
    }

    [Fact]
    public async Task A_hint_spends_a_guess_and_giving_up_is_a_loss_that_shows_the_answer()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/back-of-the-card/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var answer = await AnswerOf(puzzleId);

        // A hint names no one, opens the first step and still keeps the name back. The same request id saves it once.
        var request = new { requestId = Guid.NewGuid() };
        var hinted = await Json(await client.PostAsJsonAsync($"/api/back-of-the-card/{puzzleId}/hint", request));
        var hint = Assert.Single(hinted.GetProperty("guesses").EnumerateArray());
        Assert.Equal((0, false, "Teams"), (hint.GetProperty("playerId").GetInt32(), hint.GetProperty("correct").GetBoolean(),
            hint.GetProperty("feedback").GetProperty("hint").GetString()));
        Assert.True(hinted.GetProperty("clues").TryGetProperty("teams", out _));
        AssertHidden(hinted, answer);
        var again = await Json(await client.PostAsJsonAsync($"/api/back-of-the-card/{puzzleId}/hint", request));
        Assert.Equal(1, again.GetProperty("guesses").GetArrayLength());

        // A game with no hints says so.
        var scouting = (await Json(await client.GetAsync("/api/scouting-report/daily"))).GetProperty("puzzleId").GetInt32();
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/scouting-report/{scouting}/hint", new { requestId = Guid.NewGuid() })).StatusCode);

        var gaveUp = await Json(await client.PostAsync($"/api/back-of-the-card/{puzzleId}/give-up", null));
        Assert.Equal(("lost", true), (gaveUp.GetProperty("status").GetString(), gaveUp.GetProperty("gaveUp").GetBoolean()));
        Assert.Equal(answer.FullName, gaveUp.GetProperty("answer").GetProperty("name").GetString());
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/api/back-of-the-card/{puzzleId}/give-up", null)).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync($"/api/back-of-the-card/{puzzleId}/guess", new { playerId = answer.Id })).StatusCode);

        var stats = (await Json(await client.GetAsync("/api/me/stats"))).EnumerateArray().Single(s => s.GetProperty("game").GetString() == "back-of-the-card" && s.GetProperty("league").GetString() == "nba");
        Assert.Equal((1, 0, 0), (stats.GetProperty("played").GetInt32(), stats.GetProperty("wins").GetInt32(), stats.GetProperty("currentStreak").GetInt32()));
        var archive = await Json(await client.GetAsync("/api/back-of-the-card/archive"));
        Assert.Equal((puzzleId, "lost"), (archive[0].GetProperty("puzzleId").GetInt32(), archive[0].GetProperty("status").GetString()));

        // Games where every move already tells the player something have no give up.
        var locker = (await Json(await client.GetAsync("/api/wrong-locker/daily"))).GetProperty("puzzleId").GetInt32();
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsync($"/api/wrong-locker/{locker}/give-up", null)).StatusCode);
    }

    [Fact]
    public async Task Team_photo_hides_every_name_until_the_five_are_found_and_bench_names_are_free()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/team-photo/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var secret = JsonDocument.Parse(await Db(async db => (await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzleId)).SecretJson)).RootElement;
        var starters = secret.GetProperty("slots").EnumerateArray().Select(s => s.GetProperty("playerId").GetInt32()).ToList();
        var bench = secret.GetProperty("bench").EnumerateArray().Select(b => b.GetInt32()).ToList();

        Assert.Equal(("team-photo", 4, "playing", 5), (daily.GetProperty("game").GetString(), daily.GetProperty("maxGuesses").GetInt32(),
            daily.GetProperty("status").GetString(), daily.GetProperty("payload").GetProperty("slots").GetArrayLength()));
        foreach (var id in starters) AssertHidden(daily, await Db(db => db.Players.AsNoTracking().SingleAsync(p => p.Id == id)));

        // A bench player is not a miss; someone who was not on the team is. The daily is any Finals team the
        // fixtures can build, and one of them (2021-22 Golden State) has no one beyond its five.
        if (bench.Count > 0)
        {
            var benched = await Json(await client.PostAsJsonAsync($"/api/team-photo/{puzzleId}/guess", new { playerId = bench[0] }));
            var free = benched.GetProperty("guesses")[0];
            Assert.True(free.GetProperty("feedback").GetProperty("bench").GetBoolean());
            Assert.False(free.GetProperty("miss").GetBoolean());
        }
        var outsider = await Db(db => db.Players.AsNoTracking()
            .Where(p => p.League!.Code == "nba" && !starters.Contains(p.Id) && !bench.Contains(p.Id)).Select(p => p.Id).FirstAsync());
        var missed = await Json(await client.PostAsJsonAsync($"/api/team-photo/{puzzleId}/guess", new { playerId = outsider }));
        var last = missed.GetProperty("guesses");
        Assert.False(last[last.GetArrayLength() - 1].GetProperty("correct").GetBoolean());

        JsonElement state = missed;
        foreach (var id in starters)
            state = await Json(await client.PostAsJsonAsync($"/api/team-photo/{puzzleId}/guess", new { playerId = id }));
        Assert.Equal("won", state.GetProperty("status").GetString());
        Assert.Equal(5, state.GetProperty("answer").GetProperty("slots").GetArrayLength());

        var stats = await Json(await client.GetAsync("/api/me/stats"));
        var photo = stats.EnumerateArray().Single(s => s.GetProperty("game").GetString() == "team-photo" && s.GetProperty("league").GetString() == "nba");
        Assert.Equal([0, 1, 0, 0], photo.GetProperty("distribution").EnumerateArray().Select(d => d.GetInt32())); // one miss
        // The home page hears misses, not guesses: six or seven guesses, one of them a miss.
        var today = await Json(await client.GetAsync("/api/me/today"));
        Assert.Equal(1, today.EnumerateArray().Single(t => t.GetProperty("game").GetString() == "team-photo" && t.GetProperty("league").GetString() == "nba").GetProperty("guesses").GetInt32());
        // Recent results count misses the same way.
        var history = await Json(await client.GetAsync("/api/me/history"));
        Assert.Equal(("team-photo", "won", 1, 4), (history[0].GetProperty("game").GetString(), history[0].GetProperty("status").GetString(),
            history[0].GetProperty("guesses").GetInt32(), history[0].GetProperty("maxGuesses").GetInt32()));
    }

    /// <summary>Gives some fixture players a birthplace, as the Wikidata step would, so Born and Raised can make a puzzle.</summary>
    private Task SeedBirthplacesAsync() => Db(async db =>
    {
        (string Bref, string Place, double Lat, double Lon)[] born =
        [
            ("jamesle01", "Akron", 41.0814, -81.5185), ("duranke01", "Washington, D.C.", 38.9072, -77.0369),
            ("rosede01", "Chicago", 41.8781, -87.6298), ("bryanko01", "Philadelphia", 39.9526, -75.1652),
            ("hardeja01", "Los Angeles", 34.0522, -118.2437), ("howardw01", "Atlanta", 33.749, -84.388),
            ("foxde01", "New Orleans", 29.9511, -90.0715), ("tatumja01", "St. Louis", 38.627, -90.1994),
        ];
        foreach (var b in born)
        {
            var player = await db.Players.FirstAsync(p => p.League!.Code == "nba" && (p.ExternalId == b.Bref || p.ExternalIds.Any(x => x.Value == b.Bref)));
            (player.BirthPlace, player.BirthLatitude, player.BirthLongitude, player.Country) = (b.Place, b.Lat, b.Lon, "USA");
        }
        return await db.SaveChangesAsync();
    });

    [Fact]
    public async Task Born_and_raised_takes_states_keeps_them_back_and_scores_the_day_in_points()
    {
        await SeedBirthplacesAsync();
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/born-and-raised/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var payload = daily.GetProperty("payload");
        Assert.Equal(("born-and-raised", 10, 5), (daily.GetProperty("game").GetString(), daily.GetProperty("maxGuesses").GetInt32(), payload.GetProperty("players").GetArrayLength()));
        Assert.DoesNotContain("\"state", payload.GetRawText());
        Assert.Equal(JsonValueKind.Null, daily.GetProperty("answer").ValueKind);

        var secret = JsonDocument.Parse(await Db(async db => (await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzleId)).SecretJson)).RootElement;
        var states = secret.GetProperty("players").EnumerateArray().Select(p => p.GetProperty("state").GetString()!).ToList();

        // A player, or a place that is not a state, is turned away.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/born-and-raised/{puzzleId}/guess", new { playerId = 1 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/born-and-raised/{puzzleId}/guess", new { state = "ZZ" })).StatusCode);

        // A miss names the distance and direction but not the answer; a hit names where he was born.
        var wrong = states[0] == "AK" ? "HI" : "AK";
        var missed = await Json(await client.PostAsJsonAsync($"/api/born-and-raised/{puzzleId}/guess", new { state = wrong, requestId = Guid.NewGuid() }));
        var miss = missed.GetProperty("guesses")[0];
        Assert.Equal((wrong, false), (miss.GetProperty("place").GetString(), miss.GetProperty("correct").GetBoolean()));
        Assert.True(miss.GetProperty("feedback").GetProperty("miles").GetInt32() > 0);
        Assert.False(miss.GetProperty("feedback").TryGetProperty("answer", out _));

        JsonElement state = missed;
        foreach (var code in states)
            state = await Json(await client.PostAsJsonAsync($"/api/born-and-raised/{puzzleId}/guess", new { state = code.ToLowerInvariant() }));
        Assert.Equal("won", state.GetProperty("status").GetString());
        Assert.Equal(5, state.GetProperty("answer").GetProperty("players").GetArrayLength());

        // 1 + 2 + 2 + 2 + 2 = 9 points: the stats count the win at 9, and the home page and recent results say 9.
        var stats = await Json(await client.GetAsync("/api/me/stats"));
        var mine = stats.EnumerateArray().Single(s => s.GetProperty("game").GetString() == "born-and-raised" && s.GetProperty("league").GetString() == "nba");
        Assert.Equal(1, mine.GetProperty("distribution")[8].GetInt32());
        var today = await Json(await client.GetAsync("/api/me/today"));
        Assert.Equal(9, today.EnumerateArray().Single(t => t.GetProperty("game").GetString() == "born-and-raised" && t.GetProperty("league").GetString() == "nba").GetProperty("guesses").GetInt32());
        var history = await Json(await client.GetAsync("/api/me/history"));
        Assert.Equal(("born-and-raised", "won", 9, 10), (history[0].GetProperty("game").GetString(), history[0].GetProperty("status").GetString(),
            history[0].GetProperty("guesses").GetInt32(), history[0].GetProperty("maxGuesses").GetInt32()));
    }

    [Fact]
    public async Task Who_had_more_keeps_the_numbers_back_takes_sides_and_ends_at_the_second_miss()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/who-had-more/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var rounds = daily.GetProperty("payload").GetProperty("rounds");
        Assert.Equal(("who-had-more", 10, 10), (daily.GetProperty("game").GetString(), daily.GetProperty("maxGuesses").GetInt32(), rounds.GetArrayLength()));
        Assert.Equal(2, rounds[0].GetProperty("players").GetArrayLength());
        Assert.DoesNotContain("values", daily.GetProperty("payload").GetRawText());
        Assert.DoesNotContain("winner", daily.GetProperty("payload").GetRawText());
        Assert.Equal(JsonValueKind.Null, daily.GetProperty("answer").ValueKind);

        var secret = JsonDocument.Parse(await Db(async db => (await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzleId)).SecretJson)).RootElement;
        var winners = secret.GetProperty("rounds").EnumerateArray().Select(r => r.GetProperty("winner").GetInt32() == 0 ? "A" : "B").ToList();

        // A named player, or a side that is not one, is turned away.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/who-had-more/{puzzleId}/guess", new { playerId = 1 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/who-had-more/{puzzleId}/guess", new { pick = "C" })).StatusCode);

        // A right pick brings back both numbers and keeps the day going; a retry of it is not counted twice.
        var receipt = Guid.NewGuid();
        var first = await Json(await client.PostAsJsonAsync($"/api/who-had-more/{puzzleId}/guess", new { pick = winners[0], requestId = receipt }));
        var again = await Json(await client.PostAsJsonAsync($"/api/who-had-more/{puzzleId}/guess", new { pick = winners[0], requestId = receipt }));
        Assert.Equal(("playing", 1), (again.GetProperty("status").GetString(), again.GetProperty("guesses").GetArrayLength()));
        var pick = first.GetProperty("guesses")[0];
        Assert.True(pick.GetProperty("correct").GetBoolean());
        Assert.Equal(2, pick.GetProperty("feedback").GetProperty("values").GetArrayLength());
        Assert.Equal(JsonValueKind.Null, first.GetProperty("answer").ValueKind);

        JsonElement state = first;
        for (var round = 1; round < 6; round++)
            state = await Json(await client.PostAsJsonAsync($"/api/who-had-more/{puzzleId}/guess", new { pick = winners[round].ToLowerInvariant() }));
        Assert.Equal("playing", state.GetProperty("status").GetString());

        // Six right, then a miss: the first is forgiven, and the numbers still to come stay back.
        state = await Json(await client.PostAsJsonAsync($"/api/who-had-more/{puzzleId}/guess", new { pick = winners[6] == "A" ? "B" : "A" }));
        Assert.Equal("playing", state.GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Null, state.GetProperty("answer").ValueKind);

        // The second miss ends the day, won on six points, and every number is shown.
        state = await Json(await client.PostAsJsonAsync($"/api/who-had-more/{puzzleId}/guess", new { pick = winners[7] == "A" ? "B" : "A" }));
        Assert.Equal("won", state.GetProperty("status").GetString());
        Assert.Equal(10, state.GetProperty("answer").GetProperty("rounds").GetArrayLength());
        Assert.Equal(HttpStatusCode.Conflict, (await client.PostAsJsonAsync($"/api/who-had-more/{puzzleId}/guess", new { pick = winners[8] })).StatusCode);

        var stats = await Json(await client.GetAsync("/api/me/stats"));
        var mine = stats.EnumerateArray().Single(s => s.GetProperty("game").GetString() == "who-had-more" && s.GetProperty("league").GetString() == "nba");
        Assert.Equal((1, 6), (mine.GetProperty("distribution")[5].GetInt32(), mine.GetProperty("totalPoints").GetInt32()));
        var today = await Json(await client.GetAsync("/api/me/today"));
        Assert.Equal(6, today.EnumerateArray().Single(t => t.GetProperty("game").GetString() == "who-had-more" && t.GetProperty("league").GetString() == "nba").GetProperty("guesses").GetInt32());
    }

    [Fact]
    public async Task Home_field_takes_pins_keeps_the_venues_back_and_scores_the_day_in_points()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/home-field/daily?league=nfl"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var payload = daily.GetProperty("payload");
        Assert.Equal(("home-field", 15, 5), (daily.GetProperty("game").GetString(), daily.GetProperty("maxGuesses").GetInt32(), payload.GetProperty("venues").GetArrayLength()));
        Assert.DoesNotContain("latitude", payload.GetRawText());
        Assert.Equal(JsonValueKind.Null, daily.GetProperty("answer").ValueKind);

        var secret = JsonDocument.Parse(await Db(async db => (await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzleId)).SecretJson)).RootElement;
        var pins = secret.GetProperty("venues").EnumerateArray()
            .Select(v => string.Create(CultureInfo.InvariantCulture, $"{v.GetProperty("latitude").GetDouble():0.00},{v.GetProperty("longitude").GetDouble():0.00}"))
            .ToList();

        // A player, a state code or a pin in Canada is turned away.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/home-field/{puzzleId}/guess", new { playerId = 1 })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/home-field/{puzzleId}/guess", new { place = "OH" })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/home-field/{puzzleId}/guess", new { place = "43.65,-79.38" })).StatusCode);

        // Each pin is told how far off it was and where the venue is.
        var first = await Json(await client.PostAsJsonAsync($"/api/home-field/{puzzleId}/guess", new { place = pins[0], requestId = Guid.NewGuid() }));
        var pin = first.GetProperty("guesses")[0];
        Assert.Equal((pins[0], true, 3), (pin.GetProperty("place").GetString(), pin.GetProperty("correct").GetBoolean(), pin.GetProperty("feedback").GetProperty("points").GetInt32()));
        Assert.True(pin.GetProperty("feedback").GetProperty("answer").TryGetProperty("city", out _));

        JsonElement state = first;
        foreach (var place in pins.Skip(1))
            state = await Json(await client.PostAsJsonAsync($"/api/home-field/{puzzleId}/guess", new { place }));
        Assert.Equal("won", state.GetProperty("status").GetString());
        Assert.Equal(5, state.GetProperty("answer").GetProperty("venues").GetArrayLength());

        var stats = await Json(await client.GetAsync("/api/me/stats"));
        var mine = stats.EnumerateArray().Single(s => s.GetProperty("game").GetString() == "home-field" && s.GetProperty("league").GetString() == "nfl");
        Assert.Equal(1, mine.GetProperty("distribution")[14].GetInt32());
        var history = await Json(await client.GetAsync("/api/me/history"));
        Assert.Equal(("home-field", "won", 15, 15), (history[0].GetProperty("game").GetString(), history[0].GetProperty("status").GetString(),
            history[0].GetProperty("guesses").GetInt32(), history[0].GetProperty("maxGuesses").GetInt32()));
    }

    [Fact]
    public async Task Both_benches_takes_a_player_per_square_and_shows_the_crowd_only_after()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/both-benches/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var payload = daily.GetProperty("payload");
        Assert.Equal(("both-benches", 9, 3, 3), (daily.GetProperty("game").GetString(), daily.GetProperty("maxGuesses").GetInt32(),
            payload.GetProperty("rows").GetArrayLength(), payload.GetProperty("columns").GetArrayLength()));
        Assert.Equal(JsonValueKind.Null, daily.GetProperty("answer").ValueKind);

        var secret = JsonDocument.Parse(await Db(async db => (await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzleId)).SecretJson)).RootElement;
        var fits = secret.GetProperty("squares")[0].GetProperty("best")[0].GetProperty("playerId").GetInt32();

        // A name with no square, or a square off the grid, is turned away.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/both-benches/{puzzleId}/guess", new { playerId = fits })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/both-benches/{puzzleId}/guess", new { playerId = fits, square = 9 })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await client.GetAsync($"/api/both-benches/{puzzleId}/crowd")).StatusCode);

        var filled = await Json(await client.PostAsJsonAsync($"/api/both-benches/{puzzleId}/guess", new { playerId = fits, square = 0, requestId = Guid.NewGuid() }));
        var guess = filled.GetProperty("guesses")[0];
        Assert.Equal(("0", true), (guess.GetProperty("place").GetString(), guess.GetProperty("correct").GetBoolean()));
        // The same player cannot fill a second square.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/both-benches/{puzzleId}/guess", new { playerId = fits, square = 1 })).StatusCode);

        // Stopping keeps the one square: a point, not enough to win.
        var stopped = await Json(await client.PostAsync($"/api/both-benches/{puzzleId}/give-up", null));
        Assert.Equal("lost", stopped.GetProperty("status").GetString());
        Assert.Equal(9, stopped.GetProperty("answer").GetProperty("squares").GetArrayLength());

        var crowd = await Json(await client.GetAsync($"/api/both-benches/{puzzleId}/crowd"));
        // First to finish: nobody to compare with yet, so no plays, no score and no share.
        Assert.Equal((0, 0, 0), (crowd.GetProperty("plays").GetInt32(), crowd.GetProperty("deepCuts").GetInt32(), crowd.GetProperty("squares")[0].GetProperty("percent").GetInt32()));
        Assert.Equal(fits, crowd.GetProperty("squares")[0].GetProperty("mine").GetProperty("playerId").GetInt32());

        var today = await Json(await client.GetAsync("/api/me/today"));
        Assert.Equal(1, today.EnumerateArray().Single(t => t.GetProperty("game").GetString() == "both-benches" && t.GetProperty("league").GetString() == "nba").GetProperty("guesses").GetInt32());
    }

    [Fact]
    public async Task Pass_it_on_keeps_the_chain_back_until_the_end_and_links_are_free()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/pass-it-on/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var secret = JsonDocument.Parse(await Db(async db => (await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzleId)).SecretJson)).RootElement;
        var path = secret.GetProperty("path").EnumerateArray().Select(s => s.GetProperty("playerId").GetInt32()).ToList();
        var par = secret.GetProperty("par").GetInt32();

        Assert.Equal(("pass-it-on", 3, "playing"), (daily.GetProperty("game").GetString(), daily.GetProperty("maxGuesses").GetInt32(), daily.GetProperty("status").GetString()));
        Assert.Equal(path[0], daily.GetProperty("payload").GetProperty("start").GetProperty("playerId").GetInt32());
        Assert.Equal(path[^1], daily.GetProperty("payload").GetProperty("end").GetProperty("playerId").GetInt32());
        Assert.InRange(par, 2, 5);
        // The middle of the chain stays back. Only full names: an end player's name may hold a middle player's last
        // name ("Karl-Anthony Towns" and Carmelo Anthony).
        foreach (var id in path.Skip(1).SkipLast(1))
        {
            var middle = await Db(db => db.Players.AsNoTracking().SingleAsync(p => p.Id == id));
            Assert.DoesNotContain($"\"{middle.FullName}\"", daily.GetRawText());
            Assert.DoesNotContain($"\"playerId\":{middle.Id},", daily.GetRawText());
        }
        Assert.Equal(JsonValueKind.Null, daily.GetProperty("answer").ValueKind);
        Assert.DoesNotContain("\"par\"", daily.GetProperty("payload").GetRawText());

        // Someone who never shared a team-season with the start player is a miss, with a team to try as a hint.
        var outsider = await Db(async db =>
        {
            var spells = await db.PlayerSeasonStats.AsNoTracking().Where(s => s.PlayerId == path[0] && s.TeamId != null).Select(s => new { s.TeamId, s.Season }).ToListAsync();
            var teams = spells.Select(s => s.TeamId).ToHashSet();
            return await db.Players.AsNoTracking()
                .Where(p => p.League!.Code == "nba" && !path.Contains(p.Id) && p.SeasonStats.Any() && !p.SeasonStats.Any(s => teams.Contains(s.TeamId)) && !p.Stints.Any(s => teams.Contains(s.TeamId)))
                .Select(p => p.Id).FirstAsync();
        });
        var missed = await Json(await client.PostAsJsonAsync($"/api/pass-it-on/{puzzleId}/guess", new { playerId = outsider }));
        Assert.True(missed.GetProperty("guesses")[0].GetProperty("feedback").GetProperty("hint").TryGetProperty("abbreviation", out _));
        Assert.Equal(JsonValueKind.Null, missed.GetProperty("answer").ValueKind);

        JsonElement state = missed;
        foreach (var id in path.Skip(1))
        {
            state = await Json(await client.PostAsJsonAsync($"/api/pass-it-on/{puzzleId}/guess", new { playerId = id }));
            var last = state.GetProperty("guesses")[state.GetProperty("guesses").GetArrayLength() - 1];
            Assert.True(last.GetProperty("feedback").TryGetProperty("via", out _));
        }
        Assert.Equal("won", state.GetProperty("status").GetString());
        Assert.Equal(par, state.GetProperty("answer").GetProperty("par").GetInt32());

        var stats = await Json(await client.GetAsync("/api/me/stats"));
        var mine = stats.EnumerateArray().Single(s => s.GetProperty("game").GetString() == "pass-it-on" && s.GetProperty("league").GetString() == "nba");
        Assert.Equal([0, 1, 0], mine.GetProperty("distribution").EnumerateArray().Select(d => d.GetInt32())); // one miss
        var today = await Json(await client.GetAsync("/api/me/today"));
        Assert.Equal(1, today.EnumerateArray().Single(t => t.GetProperty("game").GetString() == "pass-it-on" && t.GetProperty("league").GetString() == "nba").GetProperty("guesses").GetInt32());
    }

    [Fact]
    public async Task Trophy_room_hides_the_winners_opens_a_hint_per_miss_and_counts_misses()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/trophy-room/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var secret = JsonDocument.Parse(await Db(async db => (await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzleId)).SecretJson)).RootElement;
        var winners = secret.GetProperty("winners").EnumerateArray().Select(s => s.GetProperty("playerId").GetInt32()).Distinct().ToList();

        Assert.Equal(("trophy-room", 4, "playing"), (daily.GetProperty("game").GetString(), daily.GetProperty("maxGuesses").GetInt32(), daily.GetProperty("status").GetString()));
        Assert.True(daily.GetProperty("payload").GetProperty("trophies").GetArrayLength() >= 4);
        Assert.Equal(0, daily.GetProperty("clues").GetProperty("open").GetInt32());
        foreach (var id in winners) AssertHidden(daily, await Db(db => db.Players.AsNoTracking().SingleAsync(p => p.Id == id)));

        var outsider = await Db(db => db.Players.AsNoTracking()
            .Where(p => p.League!.Code == "nba" && !winners.Contains(p.Id)).Select(p => p.Id).FirstAsync());
        var missed = await Json(await client.PostAsJsonAsync($"/api/trophy-room/{puzzleId}/guess", new { playerId = outsider }));
        Assert.Equal(1, missed.GetProperty("clues").GetProperty("open").GetInt32());
        Assert.True(missed.GetProperty("answer").ValueKind == JsonValueKind.Null);

        JsonElement state = missed;
        foreach (var id in winners)
            state = await Json(await client.PostAsJsonAsync($"/api/trophy-room/{puzzleId}/guess", new { playerId = id }));
        Assert.Equal("won", state.GetProperty("status").GetString());
        Assert.Equal(secret.GetProperty("winners").GetArrayLength(), state.GetProperty("answer").GetProperty("winners").GetArrayLength());

        var stats = await Json(await client.GetAsync("/api/me/stats"));
        var room = stats.EnumerateArray().Single(s => s.GetProperty("game").GetString() == "trophy-room" && s.GetProperty("league").GetString() == "nba");
        Assert.Equal([0, 1, 0, 0], room.GetProperty("distribution").EnumerateArray().Select(d => d.GetInt32()));
        var today = await Json(await client.GetAsync("/api/me/today"));
        Assert.Equal(1, today.EnumerateArray().Single(t => t.GetProperty("game").GetString() == "trophy-room" && t.GetProperty("league").GetString() == "nba").GetProperty("guesses").GetInt32());
    }

    [Fact]
    public async Task Draft_class_hides_the_picks_until_the_end_and_judges_each_order()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/draft-class/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var secret = JsonDocument.Parse(await Db(async db => (await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzleId)).SecretJson)).RootElement;
        var right = secret.GetProperty("picks").EnumerateArray().Select(p => p.GetProperty("playerId").GetInt32()).ToList();
        var board = daily.GetProperty("payload").GetProperty("players").EnumerateArray().Select(p => p.GetProperty("playerId").GetInt32()).ToList();

        Assert.Equal(("draft-class", 3, "playing", 5), (daily.GetProperty("game").GetString(), daily.GetProperty("maxGuesses").GetInt32(),
            daily.GetProperty("status").GetString(), board.Count));
        Assert.Equal(right.Order(), board.Order());
        Assert.DoesNotContain("\"pick\"", daily.GetRawText());
        Assert.Equal(JsonValueKind.Null, daily.GetProperty("answer").ValueKind);

        // A name is no way to play it, and an order must hold the board's five.
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/draft-class/{puzzleId}/guess", new { playerId = board[0] })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/draft-class/{puzzleId}/order", new { order = board.Take(4) })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await client.PostAsJsonAsync($"/api/draft-class/{puzzleId}/order", new { })).StatusCode);

        var wrong = new[] { right[1], right[0], right[2], right[3], right[4] };
        var missed = await Json(await client.PostAsJsonAsync($"/api/draft-class/{puzzleId}/order", new { order = wrong, requestId = Guid.NewGuid() }));
        Assert.Equal(["near", "near", "exact", "exact", "exact"],
            missed.GetProperty("guesses")[0].GetProperty("feedback").GetProperty("marks").EnumerateArray().Select(m => m.GetString()));
        Assert.Equal(JsonValueKind.Null, missed.GetProperty("answer").ValueKind);

        var won = await Json(await client.PostAsJsonAsync($"/api/draft-class/{puzzleId}/order", new { order = right }));
        Assert.Equal("won", won.GetProperty("status").GetString());
        var picks = won.GetProperty("answer").GetProperty("picks").EnumerateArray().ToList();
        Assert.Equal(right, picks.Select(p => p.GetProperty("playerId").GetInt32()));
        var numbers = picks.Select(p => p.GetProperty("pick").GetInt32()).ToList();
        Assert.Equal(numbers.Order(), numbers);

        var stats = await Json(await client.GetAsync("/api/me/stats"));
        var mine = stats.EnumerateArray().Single(s => s.GetProperty("game").GetString() == "draft-class" && s.GetProperty("league").GetString() == "nba");
        Assert.Equal([0, 1, 0], mine.GetProperty("distribution").EnumerateArray().Select(d => d.GetInt32()));
        var history = await Json(await client.GetAsync("/api/me/history"));
        Assert.Equal(("draft-class", "won", 2, 3), (history[0].GetProperty("game").GetString(), history[0].GetProperty("status").GetString(),
            history[0].GetProperty("guesses").GetInt32(), history[0].GetProperty("maxGuesses").GetInt32()));
    }

    [Fact]
    public async Task Practice_rounds_wait_for_a_turn_and_a_full_queue_gets_503()
    {
        var one = factory.WithWebHostBuilder(builder => builder.UseSetting(PracticeGate.AtOnceKey, "1"));
        var gate = one.Services.GetRequiredService<PracticeGate>();
        var client = one.CreateClient();
        client.DefaultRequestHeaders.Add("X-Anon-Id", Guid.NewGuid().ToString());
        Task<HttpResponseMessage> Practice() => client.PostAsync("/api/career-path/practice", null);

        // Others hold the only turn and every place in the queue.
        var held = (await gate.EnterAsync(CancellationToken.None))!;
        using var leaving = new CancellationTokenSource();
        var queue = Enumerable.Range(0, PracticeGate.Waiting).Select(_ => gate.EnterAsync(leaving.Token).AsTask()).ToList();
        var refused = await Practice();
        Assert.Equal(HttpStatusCode.ServiceUnavailable, refused.StatusCode);
        Assert.Equal("5", Assert.Single(refused.Headers.GetValues("Retry-After")));
        Assert.Contains("practice rounds", JsonDocument.Parse(await refused.Content.ReadAsStringAsync()).RootElement.GetProperty("error").GetString());
        // Playing goes on meanwhile.
        Assert.Equal(HttpStatusCode.OK, (await client.GetAsync("/api/career-path/daily")).StatusCode);

        // They leave the queue: a round now waits for the turn, and is made once it is free.
        await leaving.CancelAsync();
        foreach (var gone in queue) await Assert.ThrowsAnyAsync<OperationCanceledException>(() => gone);
        var waiting = Practice();
        Assert.NotSame(waiting, await Task.WhenAny(waiting, Task.Delay(300)));
        held.Dispose();
        Assert.Equal(HttpStatusCode.OK, (await waiting).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await Practice()).StatusCode);
    }

    [Fact]
    public async Task A_practice_round_is_a_fresh_puzzle_outside_the_calendar()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/scouting-report/daily"));

        var practice = await Json(await client.PostAsync("/api/scouting-report/practice", null));

        Assert.True(practice.GetProperty("practice").GetBoolean());
        Assert.NotEqual(daily.GetProperty("puzzleId").GetInt32(), practice.GetProperty("puzzleId").GetInt32());
        Assert.Equal(JsonValueKind.Null, practice.GetProperty("number").ValueKind);

        var again = await Json(await client.GetAsync($"/api/scouting-report/puzzles/{practice.GetProperty("puzzleId").GetInt32()}"));
        Assert.True(again.GetProperty("practice").GetBoolean());

        Assert.Equal(HttpStatusCode.NotFound, (await client.PostAsync("/api/whos-that/practice", null)).StatusCode);
    }

    [Fact]
    public async Task Practice_rounds_have_their_own_lower_limit_and_leave_guesses_alone()
    {
        using var limited = factory.WithWebHostBuilder(b => b.UseSetting("Games:PracticePerMinute", "2"));
        var client = limited.CreateClient();
        client.DefaultRequestHeaders.Add("X-Anon-Id", Guid.NewGuid().ToString());

        var statuses = new List<HttpStatusCode>();
        for (var i = 0; i < 3; i++) statuses.Add((await client.PostAsync("/api/scouting-report/practice", null)).StatusCode);
        Assert.Equal([HttpStatusCode.OK, HttpStatusCode.OK, HttpStatusCode.TooManyRequests], statuses);

        // Guesses keep their own budget.
        var daily = await Json(await client.GetAsync("/api/scouting-report/daily"));
        var guess = await client.PostAsJsonAsync($"/api/scouting-report/{daily.GetProperty("puzzleId").GetInt32()}/guess", new { playerId = 1 });
        Assert.NotEqual(HttpStatusCode.TooManyRequests, guess.StatusCode);
    }

    [Fact]
    public async Task Wrong_locker_keeps_each_link_back_until_its_odd_one_is_found()
    {
        var client = NewPlayer();
        var daily = await Json(await client.GetAsync("/api/wrong-locker/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        Assert.Equal(("wrong-locker", 3, "playing"), (daily.GetProperty("game").GetString(), daily.GetProperty("maxGuesses").GetInt32(), daily.GetProperty("status").GetString()));
        var rooms = daily.GetProperty("payload").GetProperty("rounds").EnumerateArray()
            .Select(r => r.GetProperty("players").EnumerateArray().Select(p => p.GetProperty("id").GetInt32()).ToList()).ToList();
        Assert.Equal(5, rooms.Count);
        Assert.All(rooms, r => Assert.Equal(4, r.Count));
        Assert.False(daily.TryGetProperty("answer", out var hidden) && hidden.ValueKind != JsonValueKind.Null);

        var secret = JsonDocument.Parse(await Db(async db => (await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzleId)).SecretJson)).RootElement;
        var odd = secret.GetProperty("rounds").EnumerateArray().Select(r => r.GetProperty("odd").GetProperty("id").GetInt32()).ToList();
        Assert.DoesNotContain(secret.GetProperty("rounds")[0].GetProperty("link").GetString()!, daily.GetRawText());

        var missed = await Json(await client.PostAsJsonAsync($"/api/wrong-locker/{puzzleId}/guess", new { playerId = rooms[0].First(id => id != odd[0]) }));
        var miss = missed.GetProperty("guesses")[0];
        Assert.False(miss.GetProperty("correct").GetBoolean());
        Assert.True(miss.GetProperty("feedback").TryGetProperty("hint", out _));
        Assert.False(miss.GetProperty("feedback").TryGetProperty("link", out _));

        JsonElement state = missed;
        foreach (var id in odd)
            state = await Json(await client.PostAsJsonAsync($"/api/wrong-locker/{puzzleId}/guess", new { playerId = id }));
        Assert.Equal("won", state.GetProperty("status").GetString());
        Assert.Equal(5, state.GetProperty("answer").GetProperty("rounds").GetArrayLength());

        var stats = await Json(await client.GetAsync("/api/me/stats"));
        var locker = stats.EnumerateArray().Single(s => s.GetProperty("game").GetString() == "wrong-locker" && s.GetProperty("league").GetString() == "nba");
        Assert.Equal(1, locker.GetProperty("distribution")[1].GetInt32());
    }

    [Theory]
    [InlineData("/api/whos-that/daily")]
    [InlineData("/api/whos-that/archive")]
    [InlineData("/api/admin/overview")]
    [InlineData("/api/admin/whos-that/puzzles")]
    public async Task Removed_photo_game_endpoints_are_not_available(string path)
    {
        Assert.Equal(HttpStatusCode.NotFound, (await NewPlayer().GetAsync(path)).StatusCode);
        var today = await Json(await NewPlayer().GetAsync("/api/me/today"));
        Assert.Equal(
            ["letter-jacket nba", "scouting-report nba", "scouting-report nfl", "scouting-report mlb", "scouting-report nhl",
             "career-path nba", "career-path nfl", "career-path mlb", "career-path nhl",
             "back-of-the-card nba", "back-of-the-card nfl", "back-of-the-card mlb", "back-of-the-card nhl", "team-photo nba", "team-photo nfl", "team-photo mlb", "team-photo nhl",
             "pass-it-on nba", "pass-it-on nfl", "pass-it-on mlb", "pass-it-on nhl",
             "trophy-room nba", "trophy-room nfl", "trophy-room mlb", "trophy-room nhl",
             "wrong-locker nba", "wrong-locker nfl", "wrong-locker mlb", "wrong-locker nhl",
             "draft-class nba", "draft-class nfl", "draft-class mlb", "draft-class nhl",
             "born-and-raised nba", "born-and-raised nfl", "born-and-raised mlb", "born-and-raised nhl",
             "who-had-more nba", "who-had-more nfl", "who-had-more mlb", "who-had-more nhl",
             "home-field nba", "home-field nfl", "home-field mlb", "home-field nhl",
             "both-benches nba", "both-benches nfl", "both-benches mlb", "both-benches nhl"],
            today.EnumerateArray().Select(t => $"{t.GetProperty("game").GetString()} {t.GetProperty("league").GetString()}"));
    }

    [Fact]
    public async Task A_guess_must_name_a_real_player()
    {
        var client = NewPlayer();
        var puzzleId = (await Json(await client.GetAsync("/api/scouting-report/daily"))).GetProperty("puzzleId").GetInt32();

        var noBody = await client.PostAsJsonAsync($"/api/scouting-report/{puzzleId}/guess", new { });
        var unknown = await client.PostAsJsonAsync($"/api/scouting-report/{puzzleId}/guess", new { playerId = 9_999_999 });
        var noPuzzle = await client.PostAsJsonAsync("/api/scouting-report/9999999/guess", new { playerId = 1 });

        Assert.Equal(HttpStatusCode.BadRequest, noBody.StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, unknown.StatusCode);
        Assert.Equal("Pick a player from the list.", (await unknown.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("error").GetString());
        Assert.Equal(HttpStatusCode.NotFound, noPuzzle.StatusCode);
    }
}
