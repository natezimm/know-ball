using System.Text.Json.Nodes;
using KnowBall.Domain;

namespace KnowBall.Application.Games.LetterJacket;

/// <param name="WordLength">How many tiles the board has; the word itself stays in the secret.</param>
public sealed record LetterJacketPayload(int WordLength);

public sealed record LetterJacketSecret(string Word, string Category);

/// <summary>
/// Letter Jacket's daily: one sports word a day, the same for everyone, played on the engine so it has a number, an
/// archive and a streak like the other dailies. The word is 4, 5 or 6 letters and is not used again within
/// <see cref="PuzzleScheduler.NoRepeatDays"/> days. The category and letter hints are free, as in practice. The random
/// practice rounds stay in <see cref="LetterJacketGameService"/>.
/// </summary>
public sealed class LetterJacketDailyGame(LetterJacketWordBank words) : IWordGame
{
    public const string GameSlug = "letter-jacket";
    public const string CategoryHint = "category";
    public const string LetterHint = "letter";

    public GameType Type => GameType.LetterJacket;
    public string Slug => GameSlug;
    public string Name => "Letter Jacket";
    public int MaxGuesses => LetterJacketGameService.MaxAttempts;
    public bool IsGenerated => true;
    public bool IncludesRetired => false;
    public bool OffersGiveUp => true;
    /// <summary>The answer is a word, not a player, so repeats are kept off by reading recent secrets.</summary>
    public bool ReadsRecentSecrets => true;

    public Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        var recent = (context.RecentSecrets ?? [])
            .Select(s => GameJson.Read<LetterJacketSecret>(s).Word)
            .ToList();
        var all = words.AllAnswers;
        if (all.Count == 0) return Task.FromResult<GeneratedPuzzle?>(null);
        var fresh = all.Except(recent, StringComparer.Ordinal).ToList();
        // With every word used lately, take the one whose last turn was longest ago.
        var word = fresh.Count > 0
            ? fresh[context.Random.Next(fresh.Count)]
            : all.MinBy(w => recent.LastIndexOf(w))!;
        return Task.FromResult<GeneratedPuzzle?>(new GeneratedPuzzle(
            null,
            GameJson.Write(new LetterJacketPayload(word.Length)),
            GameJson.Write(new LetterJacketSecret(word, words.CategoryOf(word)))));
    }

    public WordJudgement Judge(Puzzle puzzle, string word)
    {
        var answer = Secret(puzzle).Word;
        var guess = word.Trim().ToLowerInvariant();
        if (guess.Length == 0 || !guess.All(char.IsAsciiLetterLower))
            return new(false, null, "Type a word using letters only.");
        if (guess.Length != answer.Length)
            return new(false, null, $"Guess must be {answer.Length} letters.");
        if (!words.IsAllowedGuess(guess))
            return new(false, null, "Not in the word list. Try again.");

        var score = LetterJacketScorer.Score(answer, guess);
        return new(guess == answer, new JsonObject
        {
            ["word"] = guess,
            ["score"] = new JsonArray(score.Select(s => (JsonNode)JsonValue.Create(s.ToString().ToLowerInvariant())).ToArray()),
        });
    }

    public WordHint OpenHint(Puzzle puzzle, IReadOnlyList<GuessRecord> guesses, string type)
    {
        var secret = Secret(puzzle);
        // A hint already open comes back as it was, so asking twice never opens a second letter.
        if (guesses.Select(HintOf).FirstOrDefault(h => h?["type"]?.GetValue<string>() == type) is { } open)
            return new(open.DeepClone());

        switch (type)
        {
            case CategoryHint:
                return new(new JsonObject { ["type"] = CategoryHint, ["category"] = secret.Category });
            case LetterHint:
                var solved = new HashSet<int>();
                foreach (var guess in guesses.Where(g => !g.IsHint))
                    if (guess.Feedback?["score"] is JsonArray score)
                        for (var i = 0; i < score.Count; i++)
                            if (score[i]?.GetValue<string>() == "correct") solved.Add(i);
                // The same order of letters for everyone on the day, so the hint is not a reroll.
                var order = Enumerable.Range(0, secret.Word.Length).ToArray();
                new Random(puzzle.Id).Shuffle(order);
                var next = order.Where(i => !solved.Contains(i)).Cast<int?>().FirstOrDefault();
                if (next is not { } position)
                    return new(null, "You've already found every letter's position. Use your green tiles to finish!");
                return new(new JsonObject
                {
                    ["type"] = LetterHint,
                    ["position"] = position + 1,
                    ["letter"] = secret.Word[position].ToString(),
                });
            default:
                return new(null, "Unknown hint type");
        }
    }

    public Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken) =>
        throw new NotSupportedException("Letter Jacket is played with words; see Judge.");

    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete) => null;

    public JsonNode Reveal(Puzzle puzzle)
    {
        var secret = Secret(puzzle);
        return new JsonObject { ["word"] = secret.Word, ["category"] = secret.Category };
    }

    private static LetterJacketSecret Secret(Puzzle puzzle) => GameJson.Read<LetterJacketSecret>(puzzle.SecretJson);

    private static JsonNode? HintOf(GuessRecord guess) => guess.IsHint ? guess.Feedback!["hint"] : null;
}
