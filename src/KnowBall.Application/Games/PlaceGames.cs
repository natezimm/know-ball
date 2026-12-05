using KnowBall.Domain;

namespace KnowBall.Application.Games;

/// <summary>
/// A daily game whose guesses are places on a map rather than players: Born and Raised. The engine still keeps the
/// calendar, saved progress, stats and the answer back; the game judges each place and says when the day is over.
/// </summary>
public interface IPlaceGame : IGame
{
    /// <summary>Judges a place, by its code, against the round the earlier guesses have reached.</summary>
    PlaceJudgement Judge(Puzzle puzzle, IReadOnlyList<GuessRecord> guesses, string place, Guid? requestId);

    /// <summary>Points so far, and whether the day is over and won.</summary>
    PlaceScore Score(IReadOnlyList<GuessRecord> guesses);
}

/// <summary>Either the guess to save, or why the place cannot be guessed now.</summary>
public sealed record PlaceJudgement(GuessRecord? Guess, string? Error = null);

/// <param name="Points">Points so far; what lists and the home page show for this game.</param>
public sealed record PlaceScore(int Points, bool Complete, bool Solved);
