using System.Text.Json.Nodes;
using KnowBall.Domain;

namespace KnowBall.Application.Games;

/// <summary>
/// A daily game whose guesses are typed words rather than players: Letter Jacket's daily. The engine still keeps the
/// calendar, saved progress, streaks, the archive and the answer back; the game scores each word and opens its hints.
/// Hints are free here: they are saved with the guesses but never count against the limit.
/// </summary>
public interface IWordGame : IGame
{
    /// <summary>Scores a word, or says why it cannot be guessed (wrong length, not a real word).</summary>
    WordJudgement Judge(Puzzle puzzle, string word);

    /// <summary>What a hint of this kind opens, given the guesses so far; null with an error when it cannot be opened.</summary>
    WordHint OpenHint(Puzzle puzzle, IReadOnlyList<GuessRecord> guesses, string type);
}

/// <summary>Either the feedback to save with the word, or why it was turned away (nothing is saved then).</summary>
public sealed record WordJudgement(bool Correct, JsonNode? Feedback, string? Error = null);

/// <summary>Either the hint's detail, saved as a free hint, or why it could not be opened.</summary>
public sealed record WordHint(JsonNode? Detail, string? Error = null);
