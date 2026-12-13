using System.Text.Json;
using System.Text.Json.Nodes;
using KnowBall.Application.Numbers;
using KnowBall.Domain;
using Microsoft.EntityFrameworkCore;

namespace KnowBall.Infrastructure.Persistence;

public sealed record NumbersAnswer(string QuestionId, string OptionId, Guid RequestId);
public sealed record NumbersMove(string QuestionId, string? OptionId, Guid RequestId, int ExpectedRevision);
public sealed record NumbersStart(string[] Leagues, string[] Topics, int? FromYear, int? ThroughYear, Guid RequestId, bool AllowRepeats = false);
/// <summary>One finished daily quiz: its Eastern date and how many of the five this player got right.</summary>
public sealed record NumbersRound(DateOnly Date, int Correct);
/// <summary>A player's daily quiz record. Practice rounds never count.</summary>
public sealed record NumbersStats(int Played, int Perfect, int Correct, int CurrentStreak, int BestStreak,
    /// <summary>Finished rounds by score: index 0 is none right, index 5 all five.</summary>
    IReadOnlyList<int> Distribution, IReadOnlyList<NumbersRound> Recent);
public sealed class NumbersFailure(int status, string message) : Exception(message) { public int Status => status; }

public sealed class NumbersPlayService(TriviaDbContext db, TimeProvider clock)
{
    private const int RoundLength = 5;
    public static readonly string[] Topics = ["history", "nicknames", "awards", "teams", "playoff-moments"];

    private static readonly Lazy<string> Content = new(() => {
        using var stream = typeof(NumbersPlayService).Assembly.GetManifestResourceStream("KnowBall.Infrastructure.Data.numbers-questions.json")!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    });
    private DateOnly Today => DateOnly.FromDateTime(TimeZoneInfo.ConvertTime(clock.GetUtcNow(), TimeZoneInfo.FindSystemTimeZoneById("America/New_York")).DateTime);

    public async Task<object> Daily(string owner, CancellationToken ct)
    {
        var date = Today;
        var key = date.ToString("yyyy-MM-dd");
        var shared = await db.NumbersPlays.AsNoTracking().SingleOrDefaultAsync(x => x.Owner == "_daily" && x.StartKey == key, ct);
        if (shared is null)
        {
            shared = await Create(new NumbersPlay { Id = Guid.NewGuid(), Owner = "_daily", StartKey = key, Date = date,
                SecretJson = Select(new(QuizCatalogue.Leagues, Topics), key, asOf: date, dailyOnly: true) }, ct);
        }
        var play = await db.NumbersPlays.AsNoTracking().SingleOrDefaultAsync(x => x.Owner == owner && x.StartKey == key, ct)
            ?? await Create(new NumbersPlay { Id = Guid.NewGuid(), Owner = owner, StartKey = key, Date = date, SecretJson = shared.SecretJson }, ct);
        return await Present(play, ct);
    }

    public async Task<object> Start(string owner, NumbersStart request, CancellationToken ct)
    {
        var filters = Filters(request);
        var signature = JsonSerializer.Serialize(filters);
        var key = request.RequestId.ToString();
        var existing = await db.NumbersPlays.AsNoTracking().SingleOrDefaultAsync(x => x.Owner == owner && x.StartKey == key, ct);
        if (existing is not null)
        {
            if (existing.Filters != signature) throw new NumbersFailure(409, "This start request was already used with other filters.");
            return await Present(existing, ct);
        }
        string secret;
        var recent = await RecentFamilies(owner, ct);
        try { secret = Select(CurrentTopics(filters), key, request.AllowRepeats ? null : recent, request.AllowRepeats ? recent : null, Today); }
        catch (InvalidOperationException) { throw new NumbersFailure(409,
            request.AllowRepeats ? "Not enough questions for these filters. Add leagues/topics or widen the years."
                : "Not enough fresh facts for these filters. Customize practice to widen them or explicitly allow repeats."); }
        var play = await Create(new NumbersPlay { Id = Guid.NewGuid(), Owner = owner, StartKey = key, Filters = signature,
            ExpiresAt = clock.GetUtcNow().AddDays(30), SecretJson = secret }, ct);
        if (play.Filters != signature) throw new NumbersFailure(409, "This start request was already used with other filters.");
        return await Present(play, ct);
    }

    private static QuizFilters Filters(NumbersStart request)
    {
        if (request.RequestId == Guid.Empty || request.Leagues is null || request.Topics is null ||
            request.Leagues.Length > QuizCatalogue.Leagues.Length || request.Topics.Length > QuizCatalogue.Topics.Length || request.Leagues.Length == 0 || request.Topics.Length == 0 ||
            request.Leagues.Any(l => !QuizCatalogue.Leagues.Contains(l)) || request.Topics.Any(t => !QuizCatalogue.Topics.Contains(t)) ||
            request.FromYear is < 1900 or > 2100 || request.ThroughYear is < 1900 or > 2100 ||
            request.FromYear > request.ThroughYear) throw new NumbersFailure(400, "Select supported leagues, topics and an ordered year range (1900–2100).");
        return new(request.Leagues.Distinct().Order().ToArray(), request.Topics.Distinct().Order().ToArray(), request.FromYear, request.ThroughYear);
    }

    // Keep the submitted filters as the retry signature for rounds started by older clients.
    private static QuizFilters CurrentTopics(QuizFilters filters) =>
        filters with { Topics = Topics.Where(topic => filters.Topics.Contains(topic) ||
            (topic == "playoff-moments" && filters.Topics.Contains("stats")) ||
            ((topic is "awards" or "history") && filters.Topics.Contains("seasons"))).ToArray() };

    // Reserve whole rounds, including unfinished ones, so restarting cannot offer the same facts.
    // Only the last 30 days of dailies and unexpired practice are read; the nightly import deletes
    // expired practice, so this stays small however long someone has played. On SQLite the dates are
    // stored as UTC ticks (TriviaDbContext), which compare correctly because every value is UTC.
    private async Task<HashSet<string>> RecentFamilies(string owner, CancellationToken ct)
    {
        var today = Today;
        var cutoff = today.AddDays(-29);
        var now = clock.GetUtcNow();
        var secrets = await db.NumbersPlays.AsNoTracking()
            .Where(p => p.Owner == owner && (p.Date != null ? p.Date >= cutoff && p.Date <= today : p.ExpiresAt > now))
            .Select(p => p.SecretJson).ToListAsync(ct);
        return secrets.SelectMany(s => JsonSerializer.Deserialize<JsonElement[]>(s)!)
            .Select(q => Text(q, "factFamily")).Where(f => f.Length > 0).ToHashSet();
    }

    /// <summary>Deletes practice rounds past their expiry. They can no longer be opened, so nothing is lost.</summary>
    public Task<int> PurgeExpiredAsync(CancellationToken ct = default)
    {
        var now = clock.GetUtcNow();
        return db.NumbersPlays.Where(p => p.ExpiresAt != null && p.ExpiresAt <= now).ExecuteDeleteAsync(ct);
    }

    /// <summary>
    /// Deletes daily rounds that were never finished, and each day's shared seed row, once their date is more
    /// than <paramref name="days"/> days back (never under 30, the window that keeps recent facts from
    /// repeating). They count toward no stats and today's round is the only one offered. Finished dailies are
    /// the player's record, so they stay.
    /// </summary>
    public Task<int> PurgeOldDailiesAsync(int days = MinimumDailyRetentionDays, CancellationToken ct = default)
    {
        var cutoff = Today.AddDays(-Math.Max(days, MinimumDailyRetentionDays));
        return db.NumbersPlays.Where(p => p.Date != null && p.Date < cutoff && p.Position < RoundLength).ExecuteDeleteAsync(ct);
    }

    /// <summary>The days of dailies <see cref="RecentFamilies"/> reads; retention never goes shorter.</summary>
    public const int MinimumDailyRetentionDays = 30;

    public async Task<object> Coverage(string owner, NumbersStart request, CancellationToken ct)
    {
        var filters = CurrentTopics(Filters(request));
        var recent = await RecentFamilies(owner, ct);
        using var catalogue = QuizCatalogue.Read(Content.Value);
        var today = Today;
        var eligible = catalogue.RootElement.GetProperty("questions").EnumerateArray()
            .Where(q => QuizCatalogue.Eligible(q, filters, asOf: today)).ToArray();
        bool CanSelect(IReadOnlySet<string>? reserved)
        {
            try { QuizSelection.Select(catalogue.RootElement, filters, request.RequestId.ToString(), reserved, requireApproved: false, preferVariety: true, asOf: today); return true; }
            catch (InvalidOperationException) { return false; }
        }
        return new {
            eligibleFacts = eligible.Select(q => Text(q, "factFamily")).Distinct().Count(),
            freshFacts = eligible.Select(q => Text(q, "factFamily")).Distinct().Count(f => !recent.Contains(f)),
            canStartFresh = CanSelect(recent), canStartWithRepeats = CanSelect(null),
            leagues = filters.Leagues.Select(league => new { league,
                eligible = eligible.Where(q => Text(q, "league") == league).Select(q => Text(q, "factFamily")).Distinct().Count(),
                fresh = eligible.Where(q => Text(q, "league") == league).Select(q => Text(q, "factFamily")).Distinct().Count(f => !recent.Contains(f)) }).ToArray()
        };
    }

    public async Task<object> Get(string owner, Guid id, CancellationToken ct) => await Present(await Find(owner, id, ct), ct);

    public async Task<object> Move(string owner, Guid id, NumbersMove move, bool advance, CancellationToken ct)
    {
        if (move.RequestId == Guid.Empty || string.IsNullOrWhiteSpace(move.QuestionId)) throw new NumbersFailure(400, "A question and request ID are required.");
        var play = await Find(owner, id, ct);
        var questions = JsonSerializer.Deserialize<JsonElement[]>(play.SecretJson)!;
        var answers = JsonSerializer.Deserialize<List<NumbersAnswer>>(play.AnswersJson)!;
        if (!advance)
        {
            var receipt = answers.SingleOrDefault(a => a.RequestId == move.RequestId);
            if (receipt is not null)
            {
                if (receipt.QuestionId != move.QuestionId || receipt.OptionId != move.OptionId) throw new NumbersFailure(409, "Request ID already used.");
                return await Present(play, ct);
            }
        }
        // Continue is keyed by answered question, so repeated acknowledgement cannot skip a question.
        var questionIndex = Array.FindIndex(questions, q => Text(q, "id") == move.QuestionId);
        if (advance && questionIndex >= 0 && questionIndex < play.Position) return await Present(play, ct);
        if (play.Revision != move.ExpectedRevision || play.Position >= 5 || questionIndex != play.Position)
            throw new NumbersFailure(409, "Progress changed. Reload the saved round.");
        if (advance)
        {
            if (answers.Count != play.Position + 1) throw new NumbersFailure(409, "Answer this question first.");
            play.Position++;
        }
        else
        {
            if (answers.Count != play.Position) throw new NumbersFailure(409, "This question was already answered.");
            if (!questions[play.Position].GetProperty("options").EnumerateArray().Any(o => Text(o, "id") == move.OptionId))
                throw new NumbersFailure(400, "Choose one of the offered answers.");
            answers.Add(new(move.QuestionId, move.OptionId!, move.RequestId));
            play.AnswersJson = JsonSerializer.Serialize(answers);
        }
        play.Revision++;
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { throw new NumbersFailure(409, "Progress changed. Reload the saved round."); }
        return await Present(play, ct);
    }

    /// <summary>
    /// Played, scores and streaks over this browser's finished daily quizzes. Reads only finished dailies, so
    /// unlike <see cref="Daily"/> it never creates a row and is safe to call from a stats page.
    /// </summary>
    public async Task<NumbersStats> Stats(string owner, CancellationToken ct)
    {
        var today = Today;
        var rounds = (await db.NumbersPlays.AsNoTracking()
                .Where(p => p.Owner == owner && p.Date != null && p.Date <= today && p.Position == RoundLength)
                .Select(p => new { Date = p.Date!.Value, p.SecretJson, p.AnswersJson })
                .ToListAsync(ct))
            .Select(p => new NumbersRound(p.Date, Score(p.SecretJson, p.AnswersJson)))
            .OrderByDescending(r => r.Date)
            .ToList();

        var distribution = new int[RoundLength + 1];
        foreach (var round in rounds) distribution[Math.Clamp(round.Correct, 0, RoundLength)]++;

        // Runs of consecutive days; the newest counts as current while it reaches today or yesterday.
        int best = 0, run = 0, current = 0;
        DateOnly? previous = null;
        foreach (var date in rounds.Select(r => r.Date).Distinct().OrderBy(d => d))
        {
            run = previous is { } p && date.DayNumber == p.DayNumber + 1 ? run + 1 : 1;
            best = Math.Max(best, run);
            previous = date;
        }
        if (previous is { } last && last.DayNumber >= today.DayNumber - 1) current = run;

        return new NumbersStats(rounds.Count, rounds.Count(r => r.Correct == RoundLength), rounds.Sum(r => r.Correct),
            current, best, distribution, rounds.Take(10).ToList());
    }

    private static int Score(string secretJson, string answersJson)
    {
        var questions = JsonSerializer.Deserialize<JsonElement[]>(secretJson)!;
        var answers = JsonSerializer.Deserialize<List<NumbersAnswer>>(answersJson)!;
        return answers.Where((a, i) => i < questions.Length && a.OptionId == Text(questions[i], "correctOptionId")).Count();
    }

    private async Task<NumbersPlay> Find(string owner, Guid id, CancellationToken ct)
    {
        var play = await db.NumbersPlays.SingleOrDefaultAsync(x => x.Id == id && x.Owner == owner, ct);
        if (play is null || play.Date > Today || play.ExpiresAt <= clock.GetUtcNow())
            throw new NumbersFailure(404, "Round unavailable or expired.");
        return play;
    }
    private async Task<NumbersPlay> Create(NumbersPlay play, CancellationToken ct)
    {
        db.NumbersPlays.Add(play);
        try { await db.SaveChangesAsync(ct); return play; }
        catch (DbUpdateException)
        {
            db.Entry(play).State = EntityState.Detached;
            return await db.NumbersPlays.AsNoTracking().SingleOrDefaultAsync(x => x.Owner == play.Owner && x.StartKey == play.StartKey, ct)
                ?? throw new NumbersFailure(409, "Round creation conflicted. Retry.");
        }
    }
    private static string Select(QuizFilters filters, string seed, IReadOnlySet<string>? reserved = null, IReadOnlySet<string>? recent = null,
        DateOnly? asOf = null, bool dailyOnly = false)
    {
        using var catalogue = QuizCatalogue.Read(Content.Value);
        var set = QuizSelection.Select(catalogue.RootElement, filters, seed, reserved, requireApproved: false, preferVariety: true,
            deprioritizedFamilies: recent, dailyOnly: dailyOnly, asOf: asOf);
        var nodes = set.Select(q => JsonNode.Parse(q.GetRawText())!).ToArray();
        for (var i = 0; i < nodes.Length; i++)
        {
            // Catalogue IDs may hint at the answer. Persist only opaque
            // gameplay IDs so neither the current question nor subsequent moves disclose it.
            nodes[i]["id"] = Guid.NewGuid().ToString("N");
            var options = nodes[i]["options"]!.AsArray().Select(o => o!.DeepClone()).ToArray();
            // Opaque option IDs keep catalogue IDs from hinting at the correct answer.
            var correct = nodes[i]["correctOptionId"]!.GetValue<string>();
            foreach (var option in options) {
                var old = option["id"]!.GetValue<string>();
                var opaque = Guid.NewGuid().ToString("N"); option["id"] = opaque;
                if (old == correct) nodes[i]["correctOptionId"] = opaque;
            }
            Random.Shared.Shuffle(options);
            nodes[i]["options"] = new JsonArray(options);
        }
        return JsonSerializer.Serialize(nodes);
    }
    private async Task<object> Present(NumbersPlay play, CancellationToken ct) =>
        View(play, play.Date.HasValue ? await DailyStreak(play.Owner, ct) : null);

    /// <summary>
    /// Consecutive Eastern days, ending today or yesterday, on which this browser finished the daily round.
    /// An unfinished round today does not break a streak that ran through yesterday.
    /// </summary>
    private async Task<int> DailyStreak(string owner, CancellationToken ct)
    {
        var today = Today;
        var dates = await db.NumbersPlays.AsNoTracking()
            .Where(p => p.Owner == owner && p.Date != null && p.Date <= today && p.Position == RoundLength)
            .OrderByDescending(p => p.Date).Select(p => p.Date!.Value).Take(400).ToListAsync(ct);
        var expected = dates.Count > 0 && dates[0] == today ? today : today.AddDays(-1);
        var streak = 0;
        foreach (var date in dates)
        {
            if (date != expected) break;
            streak++; expected = expected.AddDays(-1);
        }
        return streak;
    }

    private object View(NumbersPlay play, int? dailyStreak)
    {
        if (play.ExpiresAt <= clock.GetUtcNow()) throw new NumbersFailure(404, "Practice expired. Start another round.");
        var qs = JsonSerializer.Deserialize<JsonElement[]>(play.SecretJson)!;
        var answers = JsonSerializer.Deserialize<List<NumbersAnswer>>(play.AnswersJson)!;
        var review = answers.Select((a, i) => new { question = qs[i], a.OptionId,
            correct = a.OptionId == Text(qs[i], "correctOptionId") }).ToArray();
        object? current = null;
        if (play.Position < 5) {
            var q = qs[play.Position];
            current = new { id = Text(q,"id"), prompt = Text(q,"prompt"), league = Text(q,"league"), topic = Text(q,"topic"),
                season = Text(q,"topic") == "seasons" || QuizCatalogue.TimelessTopics.Contains(Text(q,"topic")) ? null : Text(q,"season"),
                options = q.GetProperty("options").EnumerateArray().Select(o => new { id = Text(o,"id"), label = Text(o,"label") }).ToArray() };
        }
        return new { play.Id, play.Date, mode = play.Date.HasValue ? "daily" : "practice", play.Position, play.Revision,
            filters = string.IsNullOrEmpty(play.Filters) ? null : JsonSerializer.Deserialize<QuizFilters>(play.Filters),
            answeredCount = answers.Count, correctCount = review.Count(a => a.correct), dailyStreak, current, review, complete = play.Position == RoundLength };
    }
    private static string Text(JsonElement e, string p) => e.TryGetProperty(p, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString()! : "";
}
