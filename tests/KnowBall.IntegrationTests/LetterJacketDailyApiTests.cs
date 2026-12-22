using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using KnowBall.Application;

namespace KnowBall.IntegrationTests;

/// <summary>Letter Jacket's daily over HTTP: the word stays on the server until the round is over.</summary>
[Collection(ApiCollection.Name)]
public sealed class LetterJacketDailyApiTests(ApiFactory factory) : IAsyncLifetime
{
    // The daily is filed under the NBA, the league every database has once players are loaded.
    public Task InitializeAsync() => factory.EnsureHistoryAsync();

    public Task DisposeAsync() => Task.CompletedTask;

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

    private async Task<string> AnswerOf(int puzzleId)
    {
        await using var scope = factory.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ITriviaDb>();
        var secret = (await db.Puzzles.AsNoTracking().SingleAsync(p => p.Id == puzzleId)).SecretJson;
        return JsonNode.Parse(secret)!["word"]!.GetValue<string>();
    }

    [Fact]
    public async Task The_daily_word_is_hidden_until_won_and_then_counts_in_stats_today_and_the_archive()
    {
        var player = NewPlayer();
        var daily = await Json(await player.GetAsync("/api/letter-jacket/daily"));
        var puzzleId = daily.GetProperty("puzzleId").GetInt32();
        var answer = await AnswerOf(puzzleId);
        Assert.Equal(answer.Length, daily.GetProperty("payload").GetProperty("wordLength").GetInt32());
        Assert.Equal(JsonValueKind.Null, daily.GetProperty("answer").ValueKind);
        Assert.DoesNotContain(answer, daily.GetRawText());

        var hint = await Json(await player.PostAsJsonAsync($"/api/letter-jacket/{puzzleId}/hint", new { type = "letter", requestId = Guid.NewGuid() }));
        Assert.Equal("playing", hint.GetProperty("status").GetString());
        Assert.Equal(JsonValueKind.Null, hint.GetProperty("answer").ValueKind);

        var notAWord = await player.PostAsJsonAsync($"/api/letter-jacket/{puzzleId}/guess", new { word = new string('q', answer.Length), requestId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.BadRequest, notAWord.StatusCode);

        var won = await Json(await player.PostAsJsonAsync($"/api/letter-jacket/{puzzleId}/guess", new { word = answer, requestId = Guid.NewGuid() }));
        Assert.Equal("won", won.GetProperty("status").GetString());
        Assert.Equal(answer, won.GetProperty("answer").GetProperty("word").GetString());

        var stats = await Json(await player.GetAsync("/api/me/stats"));
        var mine = stats.EnumerateArray().Single(s => s.GetProperty("game").GetString() == "letter-jacket");
        Assert.Equal(1, mine.GetProperty("wins").GetInt32());
        Assert.Equal(1, mine.GetProperty("currentStreak").GetInt32());

        var today = await Json(await player.GetAsync("/api/me/today"));
        var entry = today.EnumerateArray().Single(t => t.GetProperty("game").GetString() == "letter-jacket");
        Assert.Equal("won", entry.GetProperty("status").GetString());
        Assert.Equal(1, entry.GetProperty("guesses").GetInt32());

        var archive = await Json(await player.GetAsync("/api/letter-jacket/archive"));
        Assert.Contains(archive.EnumerateArray(), a => a.GetProperty("puzzleId").GetInt32() == puzzleId && a.GetProperty("status").GetString() == "won");
    }

    [Fact]
    public async Task The_random_practice_rounds_still_work_beside_the_daily()
    {
        var player = NewPlayer();
        var started = await player.PostAsJsonAsync("/api/letter-jacket/games", new { wordLength = 4 });
        Assert.Equal(HttpStatusCode.Created, started.StatusCode);
        Assert.Equal(4, (await started.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("wordLength").GetInt32());
    }
}
