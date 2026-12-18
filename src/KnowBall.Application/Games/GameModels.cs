using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using KnowBall.Domain;

namespace KnowBall.Application.Games;

/// <summary>
/// One guess-the-player game. The engine (<see cref="GameService"/>) handles everything the games
/// share: the daily calendar, saved progress, guess limits and keeping the answer back until
/// the game is over. A game supplies its puzzles, its clues and how it judges a guess.
/// </summary>
public interface IGame
{
    GameType Type { get; }
    /// <summary>Name in URLs: "scouting-report".</summary>
    string Slug { get; }
    string Name { get; }
    int MaxGuesses { get; }
    /// <summary>True if the game makes its own puzzles; false if they are made by hand in the admin area.</summary>
    bool IsGenerated { get; }
    /// <summary>Whether the guess box offers retired players as well as current ones.</summary>
    bool IncludesRetired { get; }
    /// <summary>
    /// True when <see cref="MaxGuesses"/> limits misses rather than guesses: right answers are free, and the round
    /// is lost once the misses reach it. For a game with several answers, such as Team Photo.
    /// </summary>
    bool LimitsMisses => false;

    /// <summary>How many right guesses win the round: 1 for a guess-the-player game.</summary>
    int AnswersIn(Puzzle puzzle) => 1;

    /// <summary>
    /// True when the game avoids repeats by reading <see cref="GenerationContext.RecentSecrets"/>. Secrets can be
    /// large (Scouting Report keeps a whole roster), so the scheduler loads them only for a game that asks.
    /// </summary>
    bool ReadsRecentSecrets => false;
    /// <summary>The leagues the game has an edition for, by code, the default first. Each has its own daily puzzle.</summary>
    IReadOnlyList<string> Leagues => [LeagueCodes.Nba];

    /// <summary>A new puzzle, or null when no player qualifies.</summary>
    Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken);

    Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken);

    /// <summary>
    /// Judges a guess that depends on the guesses before it, such as Pass It On's chain, where a name must link to the
    /// last one. <paramref name="earlier"/> is this player's guesses so far, oldest first. Most games ignore them.
    /// </summary>
    Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, IReadOnlyList<GuessRecord> earlier, CancellationToken cancellationToken) =>
        EvaluateAsync(puzzle, guess, cancellationToken);

    /// <summary>
    /// True when a player guessed earlier may be named again, because a name that missed then can be right later
    /// (Pass It On). The engine then refuses no repeat; the game judges it, and should not charge one twice.
    /// </summary>
    bool RetriesMisses => false;

    /// <summary>
    /// True when the player may end the round early and see the answer. Giving up is a loss: it breaks a streak and counts
    /// as played but not won. Left off for a game whose every move already tells the player something and ends quickly.
    /// </summary>
    bool OffersGiveUp => false;

    /// <summary>
    /// What one hint opens now, saved as the feedback of a guess that names no one (<see cref="GuessRecord.IsHint"/>).
    /// A hint costs one guess, or one miss in a game that limits misses, and so opens whatever a miss would. Null when
    /// the game has no hints or nothing is left for one to open.
    /// </summary>
    JsonNode? Hint(Puzzle puzzle, IReadOnlyList<GuessRecord> earlier) => null;

    /// <summary>What the player has unlocked after this many wrong guesses. Null if the game has no step-by-step clues.</summary>
    JsonNode? Clues(Puzzle puzzle, int misses, bool complete);

    /// <summary>The answer, sent only once the game is over.</summary>
    JsonNode Reveal(Puzzle puzzle);
}

/// <summary>
/// A game played by putting the puzzle's players in order rather than by naming players, such as Draft Class. The
/// engine saves each submitted order as one guess, so streaks, stats and the archive work as for the other games.
/// </summary>
public interface IOrderGame : IGame
{
    /// <summary>Judges one submitted order of player ids, or returns null when it is not an order of this puzzle's players.</summary>
    GuessEvaluation? EvaluateOrder(Puzzle puzzle, IReadOnlyList<int> order);
}

/// <param name="AsOf">The day the puzzle will be played; ages are worked out as of this day.</param>
/// <param name="RecentAnswerIds">Players used as answers too recently to use again.</param>
/// <param name="RecentSecrets">
/// The secrets of this game's puzzles in the same window, oldest first, for a game whose answer is not one player
/// and so cannot be kept from repeating by <paramref name="RecentAnswerIds"/>.
/// </param>
/// <param name="Practice">True for a practice round, which a game may draw from a wider pool than its dailies.</param>
public sealed record GenerationContext(
    League League,
    DateOnly AsOf,
    IReadOnlySet<int> RecentAnswerIds,
    Random Random,
    IReadOnlyList<string>? RecentSecrets = null,
    bool Practice = false);

/// <param name="AnswerPlayerId">The one player the puzzle is about; null for a puzzle with several answers.</param>
public sealed record GeneratedPuzzle(int? AnswerPlayerId, string PayloadJson, string SecretJson, int Difficulty = 0);

/// <param name="Miss">Whether the guess counts as a miss; null means it does when it is not correct.</param>
/// <param name="EndsRound">True when this guess loses the round on the game's own terms, such as a chain that has run out of links.</param>
public sealed record GuessEvaluation(bool Correct, JsonNode? Feedback = null, bool? Miss = null, bool EndsRound = false);

/// <summary>A guess as it is saved and as it is sent back to the player.</summary>
/// <param name="Miss">Set only when a wrong guess does not count as a miss (false); null means it is one when not correct.</param>
/// <param name="Place">The place guessed, by code, in a game played on a map (<see cref="IPlaceGame"/>); null in the others.</param>
public sealed record GuessRecord(int PlayerId, string Name, string? HeadshotUrl, bool Correct, JsonNode? Feedback, Guid? RequestId = null, bool? Miss = null, string? Place = null)
{
    public bool IsMiss => Miss ?? !Correct;

    /// <summary>A hint the player spent a guess on (<see cref="IGame.Hint"/>): it names no one, and its feedback holds <c>"hint"</c>.</summary>
    [JsonIgnore]
    public bool IsHint => PlayerId == 0 && Feedback is JsonObject feedback && feedback.ContainsKey("hint");

    /// <summary>A hint, saved like a guess so it counts against the limit and keeps the request-id guard.</summary>
    public static GuessRecord ForHint(JsonNode detail, Guid? requestId) =>
        new(0, "", null, false, new JsonObject { ["hint"] = detail.Parent is null ? detail : detail.DeepClone() }, requestId);
}

public static class GameStatus
{
    public const string New = "new";
    public const string Playing = "playing";
    public const string Won = "won";
    public const string Lost = "lost";
}

/// <summary>Everything the client needs to draw a puzzle. <see cref="Answer"/> is null until the game is over.</summary>
public sealed record GameState(
    string Game,
    string League,
    int PuzzleId,
    int? Number,
    DateOnly? Date,
    bool Practice,
    int MaxGuesses,
    string Status,
    JsonNode Payload,
    JsonNode? Clues,
    IReadOnlyList<GuessRecord> Guesses,
    JsonNode? Answer,
    DateTimeOffset? NextPuzzleAt,
    /// <summary>True when the round ended because the player chose to see the answer.</summary>
    bool GaveUp = false);

/// <summary>One past puzzle and how this player did on it.</summary>
public sealed record ArchiveEntry(int PuzzleId, int? Number, DateOnly Date, string Status, int Guesses);

public sealed record GameStats(
    string Game,
    string Name,
    int MaxGuesses,
    int Played,
    int Wins,
    int CurrentStreak,
    int BestStreak,
    /// <summary>Wins by number of guesses: index 0 is a first-guess win.</summary>
    IReadOnlyList<int> Distribution,
    string League = LeagueCodes.Nba,
    /// <summary>A game scored in points (Born and Raised): points over every finished daily, losses too; null for the others.</summary>
    int? TotalPoints = null);

/// <summary>
/// One finished daily, for the player's recent results. <c>Guesses</c> counts misses in a game that limits
/// misses (Team Photo), as <see cref="TodayEntry"/> does, and guesses in the others.
/// </summary>
public sealed record HistoryEntry(string Game, string Name, string League, int PuzzleId, int? Number, DateOnly Date, string Status, int Guesses, int MaxGuesses);

/// <summary>A game's place on the home page today.</summary>
public sealed record TodayEntry(string Game, string Name, bool Available, int? Number, string Status, int Guesses, int MaxGuesses, string League = LeagueCodes.Nba);

/// <summary>
/// The leagues the games come in. An edition only goes live once its league is listed in <c>Games:Leagues</c>,
/// so a new league's puzzles are not queued or numbered before the site can show them.
/// </summary>
public static class LeagueCodes
{
    public const string Nba = "nba";
    public const string Nfl = "nfl";
    public const string Mlb = "mlb";
    public const string Nhl = "nhl";

    /// <summary>Whether a season runs into the next year and is named for both (2003-04), as the NBA's and NHL's do; an NFL or MLB season is named for its one year.</summary>
    public static bool SeasonEndsNextYear(string code) => code is not (Nfl or Mlb);
}

public sealed class GameLeagueOptions
{
    /// <summary>Leagues whose editions are live, comma-separated. The NBA is always live.</summary>
    public string Leagues { get; set; } = LeagueCodes.Nba;

    public bool IsLive(string league) =>
        league == LeagueCodes.Nba
        || Leagues.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Contains(league, StringComparer.OrdinalIgnoreCase);
}

public enum GameFailure
{
    None = 0,
    Invalid,
    NotFound,
    Conflict,
}

public sealed record GameOutcome<T>(T? Result, GameFailure Failure, string? Error)
{
    public bool Ok => Failure == GameFailure.None;

    public static GameOutcome<T> Success(T result) => new(result, GameFailure.None, null);
    public static GameOutcome<T> Invalid(string error) => new(default, GameFailure.Invalid, error);
    public static GameOutcome<T> NotFound(string error) => new(default, GameFailure.NotFound, error);
    public static GameOutcome<T> Conflict(string error) => new(default, GameFailure.Conflict, error);
}

internal static class GameJson
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
    };

    public static string Write<T>(T value) => JsonSerializer.Serialize(value, Options);

    public static JsonNode Node<T>(T value) => JsonSerializer.SerializeToNode(value, Options)!;

    public static T Read<T>(string json) =>
        JsonSerializer.Deserialize<T>(json, Options) ?? throw new InvalidOperationException($"Stored {typeof(T).Name} is empty.");
}
