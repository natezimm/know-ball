using KnowBall.Domain;

namespace KnowBall.Application.Games;

/// <summary>
/// A daily game whose guesses are short codes rather than named players, scored in points: a state on Born and Raised's
/// map, a side of a Who Had More matchup, or a pin on Home Field's map. The engine still keeps the calendar, saved progress, stats and the answer
/// back; the game judges each code and says when the day is over.
/// </summary>
public interface IPlaceGame : IGame
{
    /// <summary>What to do instead, said to a request that names a player.</summary>
    string Prompt => "Pick a state on the map.";

    /// <summary>Judges a place, by its code (a state's "IL", a side's "A" or a pin's "40.81,-74.07"), against the round the earlier guesses have reached.</summary>
    PlaceJudgement Judge(Puzzle puzzle, IReadOnlyList<GuessRecord> guesses, string place, Guid? requestId);

    /// <summary>
    /// The place as it is saved, so a retried request matches its saved guess however the client wrote it: Home Field
    /// rounds a pin to two decimals. Most games save the code as given.
    /// </summary>
    string Normalize(string place) => place;

    /// <summary>Points so far, and whether the day is over and won.</summary>
    PlaceScore Score(IReadOnlyList<GuessRecord> guesses);
}

/// <summary>Either the guess to save, or why the place cannot be guessed now.</summary>
public sealed record PlaceJudgement(GuessRecord? Guess, string? Error = null);

/// <param name="Points">Points so far; what lists and the home page show for this game.</param>
public sealed record PlaceScore(int Points, bool Complete, bool Solved);
