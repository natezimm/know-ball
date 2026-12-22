using System.Net;
using System.Net.Http.Json;
using System.Text.Json;

namespace KnowBall.IntegrationTests;

[Collection(ApiCollection.Name)]
public class NumbersArchiveTests(ApiFactory factory)
{
    private static DateOnly Today => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(DateTimeOffset.UtcNow,
        TimeZoneInfo.FindSystemTimeZoneById("America/New_York")).DateTime);

    private HttpClient Client()
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Anon-Id", Guid.NewGuid().ToString());
        return client;
    }

    [Fact]
    public async Task A_past_day_opens_from_the_archive_and_shows_there_as_started()
    {
        using var client = Client();
        var day = Today.AddDays(-1).ToString("yyyy-MM-dd");

        var before = await client.GetFromJsonAsync<JsonElement>("/api/numbers-dont-lie/archive");
        Assert.Equal(Today.ToString("yyyy-MM-dd"), before[0].GetProperty("date").GetString());
        Assert.Equal("new", before[1].GetProperty("status").GetString());

        var round = await client.GetFromJsonAsync<JsonElement>($"/api/numbers-dont-lie/daily/{day}");
        Assert.Equal(day, round.GetProperty("date").GetString());
        Assert.Equal("daily", round.GetProperty("mode").GetString());
        Assert.DoesNotContain("correctOptionId", round.GetRawText());
        var question = round.GetProperty("current");
        var answer = await client.PostAsJsonAsync($"/api/numbers-dont-lie/quizzes/{round.GetProperty("id").GetGuid()}/answers", new {
            questionId = question.GetProperty("id").GetString(),
            optionId = question.GetProperty("options")[0].GetProperty("id").GetString(),
            requestId = Guid.NewGuid(), expectedRevision = 0 });
        answer.EnsureSuccessStatusCode();

        var after = await client.GetFromJsonAsync<JsonElement>("/api/numbers-dont-lie/archive");
        Assert.Equal(("playing", 1), (after[1].GetProperty("status").GetString(), after[1].GetProperty("answered").GetInt32()));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(-400)]
    public async Task Days_outside_the_archive_are_not_found(int offset)
    {
        using var client = Client();
        var response = await client.GetAsync($"/api/numbers-dont-lie/daily/{Today.AddDays(offset):yyyy-MM-dd}");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task A_date_that_is_not_a_date_is_not_found()
    {
        using var client = Client();
        var response = await client.GetAsync("/api/numbers-dont-lie/daily/yesterday");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
