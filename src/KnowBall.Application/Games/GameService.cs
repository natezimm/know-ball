using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Domain;
using KnowBall.Application.Telemetry;

namespace KnowBall.Application.Games;

/// <summary>
/// Runs every daily game: finds the puzzle, remembers each player's guesses, enforces the guess
/// limit and attaches the answer only once the game is over. Players are known by an anonymous
/// id their browser makes up; accounts come later.
/// </summary>
public sealed class GameService(ITriviaDb db, GameRegistry games, PuzzleScheduler scheduler, PuzzleCalendar calendar, TimeProvider clock)
{
    public const int ArchiveLimit = 120;
    /// <summary>How many finished dailies the recent results list goes back.</summary>
    public const int HistoryLimit = 30;

    /// <param name="league">The edition, such as "nfl"; null for the game's default.</param>
    public async Task<GameOutcome<GameState>> GetDailyAsync(string slug, string userKey, CancellationToken ct, string? league = null)
    {
        if (games.Find(slug) is not { } game) return UnknownGame<GameState>();
        if (games.League(game, league) is not { } code) return UnknownLeague<GameState>(game, league);

        var puzzle = await scheduler.GetOrCreateDailyAsync(game, calendar.Today, ct, code);
        if (puzzle is null) return GameOutcome<GameState>.NotFound($"There is no {game.Name} puzzle today.");

        return GameOutcome<GameState>.Success(BuildState(game, puzzle, await FindResultAsync(puzzle.Id, userKey, ct)));
    }

    public async Task<GameOutcome<GameState>> GetPuzzleAsync(string slug, int puzzleId, string userKey, CancellationToken ct)
    {
        if (games.Find(slug) is not { } game) return UnknownGame<GameState>();
        if (await FindPlayableAsync(game, puzzleId, ct) is not { } puzzle) return GameOutcome<GameState>.NotFound("Puzzle not found.");

        return GameOutcome<GameState>.Success(BuildState(game, puzzle, await FindResultAsync(puzzle.Id, userKey, ct)));
    }

    public async Task<GameOutcome<GameState>> StartPracticeAsync(string slug, CancellationToken ct, string? league = null)
    {
        if (games.Find(slug) is not { } game) return UnknownGame<GameState>();
        if (games.League(game, league) is not { } code) return UnknownLeague<GameState>(game, league);
        if (!game.IsGenerated) return GameOutcome<GameState>.Invalid($"{game.Name} has no practice mode.");

        var puzzle = await scheduler.CreatePracticeAsync(game, ct, code);
        return puzzle is null
            ? GameOutcome<GameState>.NotFound($"No {game.Name} puzzle could be made.")
            : GameOutcome<GameState>.Success(BuildState(game, puzzle, null));
    }

    public async Task<GameOutcome<GameState>> GuessAsync(string slug, int puzzleId, int playerId, string userKey, CancellationToken ct, Guid? requestId = null)
    {
        if (games.Find(slug) is not { } game) return UnknownGame<GameState>();
        if (game is IOrderGame) return GameOutcome<GameState>.Invalid($"{game.Name} is played by putting its players in order.");
        if (await FindPlayableAsync(game, puzzleId, ct) is not { } puzzle) return GameOutcome<GameState>.NotFound("Puzzle not found.");

        if (game is IPlaceGame place) return GameOutcome<GameState>.Invalid(place.Prompt);
        if (game is IGridGame) return GameOutcome<GameState>.Invalid("Pick a square on the grid.");
        if (game is IWordGame) return GameOutcome<GameState>.Invalid("Type a word.");

        var player = await db.Players.AsNoTracking().FirstOrDefaultAsync(p => p.Id == playerId && p.LeagueId == puzzle.LeagueId, ct);
        if (player is null) return GameOutcome<GameState>.Invalid("Pick a player from the list.");
        if (requestId == Guid.Empty) return GameOutcome<GameState>.Invalid("Invalid request ID.");

        return await SaveGuessAsync(game, puzzle, userKey, requestId, ct,
            sameRequest: previous => previous.PlayerId == playerId,
            reused: "Request ID already used for another player.",
            judge: async guesses =>
            {
                if (!game.RetriesMisses && guesses.Any(g => g.PlayerId == playerId))
                    return GameOutcome<(GuessRecord, bool)>.Invalid($"You already guessed {player.FullName}.");
                if (game is ScoutingReport.ScoutingReportGame &&
                    GameJson.Read<ScoutingReport.ScoutingSecret>(puzzle.SecretJson).Roster is { } roster && !roster.ContainsKey(playerId))
                    return GameOutcome<(GuessRecord, bool)>.Invalid("Choose a player from this puzzle's saved roster.");

                var evaluation = await game.EvaluateAsync(puzzle, player, guesses, ct);
                // Stored only when it differs from the default, so the other games' saved guesses are unchanged.
                var miss = evaluation.Miss is { } m && m != !evaluation.Correct ? m : (bool?)null;
                return GameOutcome<(GuessRecord, bool)>.Success(
                    (new GuessRecord(player.Id, player.FullName, player.HeadshotUrl, evaluation.Correct, evaluation.Feedback, requestId, miss), evaluation.EndsRound));
            });
    }

    /// <summary>
    /// Submits an order of the puzzle's players in a game played that way (<see cref="IOrderGame"/>). Each order is one
    /// guess, saved with the same request id and compare-and-swap guard as a named player.
    /// </summary>
    public async Task<GameOutcome<GameState>> SubmitOrderAsync(string slug, int puzzleId, IReadOnlyList<int> order, string userKey, CancellationToken ct, Guid? requestId = null)
    {
        if (games.Find(slug) is not { } found) return UnknownGame<GameState>();
        if (found is not IOrderGame game) return GameOutcome<GameState>.Invalid($"{found.Name} is played by naming players.");
        if (await FindPlayableAsync(game, puzzleId, ct) is not { } puzzle) return GameOutcome<GameState>.NotFound("Puzzle not found.");
        if (requestId == Guid.Empty) return GameOutcome<GameState>.Invalid("Invalid request ID.");
        if (game.EvaluateOrder(puzzle, order) is not { } evaluation) return GameOutcome<GameState>.Invalid("Put every player in this puzzle in order.");

        var key = OrderKey(order);
        return await SaveGuessAsync(game, puzzle, userKey, requestId, ct,
            sameRequest: previous => OrderKey(previous.Feedback) == key,
            reused: "Request ID already used for another order.",
            judge: guesses => Task.FromResult(guesses.Any(g => OrderKey(g.Feedback) == key)
                ? GameOutcome<(GuessRecord, bool)>.Invalid("You already tried that order.")
                : GameOutcome<(GuessRecord, bool)>.Success((new GuessRecord(0, "", null, evaluation.Correct, evaluation.Feedback, requestId), evaluation.EndsRound))));
    }

    /// <summary>
    /// Spends one guess (one miss in a game that limits misses) on a hint, in a game that offers them (<see cref="IGame.Hint"/>).
    /// The hint is saved as a guess that names no one, with the same request id and compare-and-swap guard as a named player,
    /// so a retried request saves it once. Never on the last guess, which a hint would only throw away.
    /// </summary>
    public async Task<GameOutcome<GameState>> HintAsync(string slug, int puzzleId, string userKey, CancellationToken ct, Guid? requestId = null)
    {
        if (games.Find(slug) is not { } game) return UnknownGame<GameState>();
        if (await FindPlayableAsync(game, puzzleId, ct) is not { } puzzle) return GameOutcome<GameState>.NotFound("Puzzle not found.");
        if (requestId == Guid.Empty) return GameOutcome<GameState>.Invalid("Invalid request ID.");
        if (game is IWordGame) return GameOutcome<GameState>.Invalid("Name the hint you want: category or letter.");
        if (game.Hint(puzzle, []) is null) return GameOutcome<GameState>.Invalid($"{game.Name} has no hints.");

        return await SaveGuessAsync(game, puzzle, userKey, requestId, ct,
            sameRequest: previous => previous.IsHint,
            reused: "Request ID already used for a guess.",
            judge: guesses =>
            {
                var spent = game.LimitsMisses ? guesses.Count(g => g.IsMiss) : guesses.Count;
                if (game.Hint(puzzle, guesses) is not { } detail)
                    return Task.FromResult(GameOutcome<(GuessRecord, bool)>.Invalid("There is no hint left to open."));
                if (spent + 1 >= game.MaxGuesses)
                    return Task.FromResult(GameOutcome<(GuessRecord, bool)>.Invalid("No hints on your last guess."));
                return Task.FromResult(GameOutcome<(GuessRecord, bool)>.Success((GuessRecord.ForHint(detail, requestId), false)));
            });
    }

    /// <summary>
    /// Ends the round as a loss and reveals the answer, in a game that lets the player give up (<see cref="IGame.OffersGiveUp"/>).
    /// A loss like any other for streaks and stats, except in a grid game, where the squares filled so far still score. Asking again after giving up returns the same finished state.
    /// </summary>
    public async Task<GameOutcome<GameState>> GiveUpAsync(string slug, int puzzleId, string userKey, CancellationToken ct)
    {
        if (games.Find(slug) is not { } game) return UnknownGame<GameState>();
        if (!game.OffersGiveUp) return GameOutcome<GameState>.Invalid($"{game.Name} has no give up.");
        if (await FindPlayableAsync(game, puzzleId, ct) is not { } puzzle) return GameOutcome<GameState>.NotFound("Puzzle not found.");

        for (var attempt = 0; attempt < 8; attempt++)
        {
            db.ClearTracked();
            var result = await db.UserResults.AsNoTracking().FirstOrDefaultAsync(r => r.PuzzleId == puzzle.Id && r.UserKey == userKey, ct);
            if (result?.CompletedAt is not null)
                return result.GaveUp
                    ? GameOutcome<GameState>.Success(BuildState(game, puzzle, result))
                    : GameOutcome<GameState>.Conflict("This puzzle is finished.");

            var original = result?.GuessesJson;
            var isNew = result is null;
            result ??= new UserResult { UserKey = userKey, PuzzleId = puzzle.Id, StartedAt = clock.GetUtcNow() };
            var guesses = ReadGuesses(result);
            result.HintsUsed = guesses.Count(g => g.IsMiss);
            result.GaveUp = true;
            result.Solved = false;
            result.Score = 0;
            // A grid ended early keeps what is filled: its points count, and enough of them still win.
            if (game is IGridGame grid)
            {
                var stop = grid.Stop(guesses);
                result.Score = stop.Points;
                result.Solved = stop.Solved;
            }
            result.CompletedAt = clock.GetUtcNow();
            if (!await SaveAsync(result, isNew, original, ct)) continue;
            KnowBallTelemetry.GamesFinished.Add(1, new("knowball.game", game.Slug),
                new("knowball.outcome", game is IGridGame ? "stopped" : "gave-up"), new("knowball.practice", puzzle.Status == PuzzleStatus.Practice));
            return GameOutcome<GameState>.Success(BuildState(game, puzzle, result));
        }
        return GameOutcome<GameState>.Conflict("Progress changed. Reload your saved puzzle and retry.");
    }

    /// <summary>"12,7,3": a submitted order, or the order saved in a guess's feedback, for telling two orders apart.</summary>
    private static string OrderKey(IEnumerable<int> order) => string.Join(',', order);

    private static string? OrderKey(JsonNode? feedback) =>
        feedback?["order"] is JsonArray ids ? OrderKey(ids.Select(id => id?.GetValue<int>() ?? 0)) : null;

    /// <summary>
    /// Adds one guess to the player's saved result. The existing JSON is compared and swapped rather than replaced,
    /// so a newer guess list is never overwritten: no schema change is needed and separate API instances share the guard.
    /// A retried request (same <paramref name="requestId"/>) gets the saved state back instead of a second guess.
    /// </summary>
    private async Task<GameOutcome<GameState>> SaveGuessAsync(
        IGame game, Puzzle puzzle, string userKey, Guid? requestId, CancellationToken ct,
        Func<GuessRecord, bool> sameRequest, string reused, Func<List<GuessRecord>, Task<GameOutcome<(GuessRecord Guess, bool EndsRound)>>> judge)
    {
        for (var attempt = 0; attempt < 8; attempt++)
        {
            db.ClearTracked();
            var result = await db.UserResults.AsNoTracking().FirstOrDefaultAsync(r => r.PuzzleId == puzzle.Id && r.UserKey == userKey, ct);
            var guesses = result is null ? [] : ReadGuesses(result);
            if (requestId is { } receipt && guesses.FirstOrDefault(g => g.RequestId == receipt) is { } previous)
                return sameRequest(previous)
                    ? GameOutcome<GameState>.Success(BuildState(game, puzzle, result))
                    : GameOutcome<GameState>.Conflict(reused);
            if (result?.CompletedAt is not null) return GameOutcome<GameState>.Conflict("This puzzle is finished.");

            var judged = await judge(guesses);
            if (!judged.Ok) return new GameOutcome<GameState>(null, judged.Failure, judged.Error);
            var (guess, endsRound) = judged.Result;
            guesses.Add(guess);
            var original = result?.GuessesJson;
            var isNew = result is null;
            result ??= new UserResult { UserKey = userKey, PuzzleId = puzzle.Id, StartedAt = clock.GetUtcNow() };
            var misses = guesses.Count(g => g.IsMiss);
            var solved = guess.Correct && guesses.Count(g => g.Correct) >= game.AnswersIn(puzzle);
            var spent = game.LimitsMisses ? misses : guesses.Count;
            result.GuessesJson = GameJson.Write(guesses);
            result.HintsUsed = misses;
            result.Solved = solved;
            // A game that limits misses scores a win by its misses (1 is flawless), so it fits the same distribution.
            result.Score = solved ? (game.LimitsMisses ? misses + 1 : guesses.Count) : 0;
            result.CompletedAt = solved || spent >= game.MaxGuesses || endsRound ? clock.GetUtcNow() : null;
            if (!await SaveAsync(result, isNew, original, ct)) continue;
            Record(game, puzzle, guess.Correct, result);
            return GameOutcome<GameState>.Success(BuildState(game, puzzle, result));
        }
        return GameOutcome<GameState>.Conflict("Progress changed. Reload your saved puzzle and retry.");
    }

    /// <summary>A guess in a game played on a map: a place by its code, such as a state's "IL". Idempotent by request id, as player guesses are.</summary>
    public async Task<GameOutcome<GameState>> GuessPlaceAsync(string slug, int puzzleId, string place, string userKey, CancellationToken ct, Guid? requestId = null)
    {
        if (games.Find(slug) is not { } found) return UnknownGame<GameState>();
        if (found is not IPlaceGame game) return GameOutcome<GameState>.Invalid("Pick a player from the list.");
        if (await FindPlayableAsync(game, puzzleId, ct) is not { } puzzle) return GameOutcome<GameState>.NotFound("Puzzle not found.");
        if (requestId == Guid.Empty) return GameOutcome<GameState>.Invalid("Invalid request ID.");
        place = game.Normalize(place.Trim().ToUpperInvariant());

        return await SavePointsGuessAsync(game, puzzle, userKey, requestId, ct,
            sameRequest: previous => previous.Place == place,
            reused: "Request ID already used for another place.",
            judge: guesses => Task.FromResult(game.Judge(puzzle, guesses, place, requestId)),
            fallback: "Pick a place on the map.");
    }

    /// <summary>
    /// A guess in a game played on a grid (<see cref="IGridGame"/>): a player named for one square, by its number.
    /// Idempotent by request id, as player guesses are.
    /// </summary>
    public async Task<GameOutcome<GameState>> GuessSquareAsync(string slug, int puzzleId, int square, int playerId, string userKey, CancellationToken ct, Guid? requestId = null)
    {
        if (games.Find(slug) is not { } found) return UnknownGame<GameState>();
        if (found is not IGridGame game) return GameOutcome<GameState>.Invalid("Pick a player from the list.");
        if (await FindPlayableAsync(game, puzzleId, ct) is not { } puzzle) return GameOutcome<GameState>.NotFound("Puzzle not found.");
        if (requestId == Guid.Empty) return GameOutcome<GameState>.Invalid("Invalid request ID.");
        var player = await db.Players.AsNoTracking().FirstOrDefaultAsync(p => p.Id == playerId && p.LeagueId == puzzle.LeagueId, ct);
        if (player is null) return GameOutcome<GameState>.Invalid("Pick a player from the list.");
        var cell = square.ToString(System.Globalization.CultureInfo.InvariantCulture);

        return await SavePointsGuessAsync(game, puzzle, userKey, requestId, ct,
            sameRequest: previous => previous.Place == cell && previous.PlayerId == playerId,
            reused: "Request ID already used for another guess.",
            judge: guesses => game.JudgeAsync(puzzle, guesses, square, player, requestId, ct),
            fallback: "Pick a square on the grid.");
    }

    /// <summary>
    /// Adds one guess to a points game's saved result, with the same request-id and compare-and-swap guard as
    /// <see cref="SaveGuessAsync"/>; the game's own score says when the day is over and whether it was won.
    /// </summary>
    private async Task<GameOutcome<GameState>> SavePointsGuessAsync(
        IPointsGame game, Puzzle puzzle, string userKey, Guid? requestId, CancellationToken ct,
        Func<GuessRecord, bool> sameRequest, string reused, Func<List<GuessRecord>, Task<PlaceJudgement>> judge, string fallback)
    {
        for (var attempt = 0; attempt < 8; attempt++)
        {
            db.ClearTracked();
            var result = await db.UserResults.AsNoTracking().FirstOrDefaultAsync(r => r.PuzzleId == puzzle.Id && r.UserKey == userKey, ct);
            var guesses = result is null ? [] : ReadGuesses(result);
            if (requestId is { } receipt && guesses.FirstOrDefault(g => g.RequestId == receipt) is { } previous)
                return sameRequest(previous)
                    ? GameOutcome<GameState>.Success(BuildState(game, puzzle, result))
                    : GameOutcome<GameState>.Conflict(reused);
            if (result?.CompletedAt is not null) return GameOutcome<GameState>.Conflict("This puzzle is finished.");

            var judgement = await judge(guesses);
            if (judgement.Guess is not { } guess) return GameOutcome<GameState>.Invalid(judgement.Error ?? fallback);
            guesses.Add(guess);
            var score = game.Score(guesses);
            var original = result?.GuessesJson;
            var isNew = result is null;
            result ??= new UserResult { UserKey = userKey, PuzzleId = puzzle.Id, StartedAt = clock.GetUtcNow() };
            result.GuessesJson = GameJson.Write(guesses);
            result.HintsUsed = guesses.Count(g => g.IsMiss);
            result.Solved = score.Solved;
            // Points, so the stats count wins by points on the same 1-to-MaxGuesses scale.
            result.Score = score.Points;
            result.CompletedAt = score.Complete ? clock.GetUtcNow() : null;
            if (!await SaveAsync(result, isNew, original, ct)) continue;
            Record(game, puzzle, guess.Correct, result);
            return GameOutcome<GameState>.Success(BuildState(game, puzzle, result));
        }
        return GameOutcome<GameState>.Conflict("Progress changed. Reload your saved puzzle and retry.");
    }

    /// <summary>
    /// A typed word, in a game played with words (<see cref="IWordGame"/>). A word the game turns away (not a real word,
    /// the wrong length) saves nothing. Idempotent by request id, as player guesses are. Hints saved with the guesses
    /// never count toward the limit.
    /// </summary>
    public async Task<GameOutcome<GameState>> GuessWordAsync(string slug, int puzzleId, string word, string userKey, CancellationToken ct, Guid? requestId = null)
    {
        if (games.Find(slug) is not { } found) return UnknownGame<GameState>();
        if (found is not IWordGame game) return GameOutcome<GameState>.Invalid("Pick a player from the list.");
        if (await FindPlayableAsync(game, puzzleId, ct) is not { } puzzle) return GameOutcome<GameState>.NotFound("Puzzle not found.");
        if (requestId == Guid.Empty) return GameOutcome<GameState>.Invalid("Invalid request ID.");
        if (word.Length > 20) return GameOutcome<GameState>.Invalid("Type a word using letters only.");
        word = word.Trim().ToLowerInvariant();

        return await SaveWordAsync(game, puzzle, userKey, requestId, ct,
            sameRequest: previous => !previous.IsHint && previous.Name == word,
            reused: "Request ID already used for another word.",
            judge: guesses =>
            {
                var judged = game.Judge(puzzle, word);
                if (judged.Error is { } error) return GameOutcome<GuessRecord>.Invalid(error);
                return GameOutcome<GuessRecord>.Success(new GuessRecord(0, word, null, judged.Correct, judged.Feedback, requestId));
            });
    }

    /// <summary>
    /// Opens a hint by kind ("category" or "letter") in a game played with words. Free: it is saved with the guesses so it
    /// comes back on a reload and keeps the request-id guard, but it never uses up a guess. A hint already open is
    /// returned as it was.
    /// </summary>
    public async Task<GameOutcome<GameState>> WordHintAsync(string slug, int puzzleId, string type, string userKey, CancellationToken ct, Guid? requestId = null)
    {
        if (games.Find(slug) is not { } found) return UnknownGame<GameState>();
        if (found is not IWordGame game) return GameOutcome<GameState>.Invalid($"{found.Name} has no hints of that kind.");
        if (await FindPlayableAsync(game, puzzleId, ct) is not { } puzzle) return GameOutcome<GameState>.NotFound("Puzzle not found.");
        if (requestId == Guid.Empty) return GameOutcome<GameState>.Invalid("Invalid request ID.");

        static bool OfType(GuessRecord guess, string type) => guess.IsHint && guess.Feedback!["hint"]?["type"]?.GetValue<string>() == type;

        // A hint of a kind already open changes nothing, so it is answered from the saved state.
        var saved = await FindResultAsync(puzzle.Id, userKey, ct);
        var before = saved is null ? [] : ReadGuesses(saved);
        if (before.Any(g => OfType(g, type)))
            return GameOutcome<GameState>.Success(BuildState(game, puzzle, saved));

        return await SaveWordAsync(game, puzzle, userKey, requestId, ct,
            // A request id already spent on the other kind of hint is a different request, not a retry.
            sameRequest: previous => OfType(previous, type),
            reused: "Request ID already used for a guess.",
            judge: guesses =>
            {
                var hint = game.OpenHint(puzzle, guesses, type);
                if (hint.Detail is not { } detail) return GameOutcome<GuessRecord>.Invalid(hint.Error ?? "There is no hint left to open.");
                return GameOutcome<GuessRecord>.Success(GuessRecord.ForHint(detail, requestId) with { Miss = false });
            });
    }

    /// <summary>
    /// Adds one word or free hint to the player's saved result, compare-and-swap like <see cref="SaveGuessAsync"/>. Only
    /// words count: the round is won by the right word and lost when the words reach the limit.
    /// </summary>
    private async Task<GameOutcome<GameState>> SaveWordAsync(
        IWordGame game, Puzzle puzzle, string userKey, Guid? requestId, CancellationToken ct,
        Func<GuessRecord, bool> sameRequest, string reused, Func<List<GuessRecord>, GameOutcome<GuessRecord>> judge)
    {
        for (var attempt = 0; attempt < 8; attempt++)
        {
            db.ClearTracked();
            var result = await db.UserResults.AsNoTracking().FirstOrDefaultAsync(r => r.PuzzleId == puzzle.Id && r.UserKey == userKey, ct);
            var guesses = result is null ? [] : ReadGuesses(result);
            if (requestId is { } receipt && guesses.FirstOrDefault(g => g.RequestId == receipt) is { } previous)
                return sameRequest(previous)
                    ? GameOutcome<GameState>.Success(BuildState(game, puzzle, result))
                    : GameOutcome<GameState>.Conflict(reused);
            if (result?.CompletedAt is not null) return GameOutcome<GameState>.Conflict("This puzzle is finished.");

            var judged = judge(guesses);
            if (!judged.Ok) return new GameOutcome<GameState>(null, judged.Failure, judged.Error);
            var guess = judged.Result!;
            guesses.Add(guess);
            var original = result?.GuessesJson;
            var isNew = result is null;
            result ??= new UserResult { UserKey = userKey, PuzzleId = puzzle.Id, StartedAt = clock.GetUtcNow() };
            var words = Words(guesses);
            var solved = !guess.IsHint && guess.Correct;
            result.GuessesJson = GameJson.Write(guesses);
            result.HintsUsed = guesses.Count(g => g.IsHint);
            result.Solved = solved;
            result.Score = solved ? words : 0;
            result.CompletedAt = solved || words >= game.MaxGuesses ? clock.GetUtcNow() : null;
            if (!await SaveAsync(result, isNew, original, ct)) continue;
            if (!guess.IsHint) Record(game, puzzle, guess.Correct, result);
            return GameOutcome<GameState>.Success(BuildState(game, puzzle, result));
        }
        return GameOutcome<GameState>.Conflict("Progress changed. Reload your saved puzzle and retry.");
    }

    /// <summary>The words guessed, leaving out free hints.</summary>
    private static int Words(IEnumerable<GuessRecord> guesses) => guesses.Count(g => !g.IsHint);

    /// <summary>
    /// Saves a guess list over the one it was read from (<paramref name="original"/>), compare-and-swap, so separate API
    /// instances share the same guard. False when another request got there first and the caller should read again.
    /// </summary>
    private async Task<bool> SaveAsync(UserResult result, bool isNew, string? original, CancellationToken ct)
    {
        if (isNew)
        {
            db.UserResults.Add(result);
            try { await db.SaveChangesAsync(ct); }
            catch (DbUpdateException)
            {
                db.ClearTracked();
                if (!await db.UserResults.AnyAsync(r => r.PuzzleId == result.PuzzleId && r.UserKey == result.UserKey, ct)) throw;
                return false;
            }
            return true;
        }

        var changed = await db.UserResults.Where(r => r.Id == result.Id && r.GuessesJson == original && r.CompletedAt == null)
            .ExecuteUpdateAsync(set => set
                .SetProperty(r => r.GuessesJson, result.GuessesJson)
                .SetProperty(r => r.HintsUsed, result.HintsUsed)
                .SetProperty(r => r.Solved, result.Solved)
                .SetProperty(r => r.Score, result.Score)
                .SetProperty(r => r.GaveUp, result.GaveUp)
                .SetProperty(r => r.CompletedAt, result.CompletedAt), ct);
        return changed > 0;
    }

    /// <summary>
    /// What lists show a result by: points in a game played on a map, misses in a game that limits misses (Team Photo),
    /// guesses in the others.
    /// </summary>
    private static int Used(IGame game, List<GuessRecord> guesses) => game switch
    {
        IPointsGame points => points.Score(guesses).Points,
        IWordGame => Words(guesses),
        { LimitsMisses: true } => guesses.Count(g => g.IsMiss),
        _ => guesses.Count,
    };

    /// <summary>Past dailies, newest first, with how this player did on each.</summary>
    public async Task<GameOutcome<IReadOnlyList<ArchiveEntry>>> GetArchiveAsync(string slug, string userKey, CancellationToken ct, string? league = null)
    {
        if (games.Find(slug) is not { } game) return UnknownGame<IReadOnlyList<ArchiveEntry>>();
        if (games.League(game, league) is not { } code) return UnknownLeague<IReadOnlyList<ArchiveEntry>>(game, league);

        var today = calendar.Today;
        var puzzles = await db.Puzzles.AsNoTracking()
            .Where(p => p.GameType == game.Type && p.League!.Code == code && p.Status == PuzzleStatus.Scheduled && p.Date <= today)
            .OrderByDescending(p => p.Date)
            .Take(ArchiveLimit)
            .Select(p => new { p.Id, p.Number, p.Date })
            .ToListAsync(ct);

        var ids = puzzles.Select(p => p.Id).ToList();
        var results = await db.UserResults.AsNoTracking()
            .Where(r => r.UserKey == userKey && ids.Contains(r.PuzzleId))
            .ToDictionaryAsync(r => r.PuzzleId, ct);

        IReadOnlyList<ArchiveEntry> entries = puzzles
            .Select(p =>
            {
                results.TryGetValue(p.Id, out var result);
                return new ArchiveEntry(p.Id, p.Number, p.Date!.Value, StatusOf(result), result is null ? 0 : game is IPointsGame or IWordGame ? Used(game, ReadGuesses(result)) : ReadGuesses(result).Count);
            })
            .ToList();
        return GameOutcome<IReadOnlyList<ArchiveEntry>>.Success(entries);
    }

    /// <summary>
    /// Played, win rate, streaks and guess distribution for each live edition of each game, from daily puzzles only. A
    /// past daily played from the archive counts toward played, wins and the distribution, but only a daily started on
    /// its own Eastern day counts toward a streak, so a streak cannot be built after the fact.
    /// </summary>
    public async Task<IReadOnlyList<GameStats>> GetStatsAsync(string userKey, CancellationToken ct)
    {
        var finished = (await db.UserResults.AsNoTracking()
                .Where(r => r.UserKey == userKey && r.Puzzle!.Status == PuzzleStatus.Scheduled && r.Puzzle.Date != null)
                .Select(r => new { r.Puzzle!.GameType, League = r.Puzzle.League!.Code, Date = r.Puzzle.Date!.Value, r.Solved, r.Score, r.StartedAt, r.CompletedAt })
                .ToListAsync(ct))
            .Where(r => r.CompletedAt is not null)
            .ToList();

        var today = calendar.Today;
        var stats = new List<GameStats>();
        foreach (var game in games.All)
        foreach (var league in games.LeaguesOf(game))
        {
            var mine = finished.Where(r => r.GameType == game.Type && r.League == league).ToList();
            var distribution = new int[game.MaxGuesses];
            foreach (var win in mine.Where(r => r.Solved && r.Score >= 1 && r.Score <= game.MaxGuesses)) distribution[win.Score - 1]++;

            var onTheDay = mine.Where(r => PuzzleCalendar.DayOf(r.StartedAt) == r.Date).ToList();
            var (current, best) = Streaks(onTheDay.Where(r => r.Solved).Select(r => r.Date), today);
            // Yesterday's run survives an unplayed today, but not a completed loss today.
            if (onTheDay.Any(r => r.Date == today && !r.Solved)) current = 0;
            // A points game's average counts every day played, so a 5-point loss lowers it as a 10 raises it.
            int? totalPoints = game is IPointsGame ? mine.Sum(r => r.Score) : null;
            stats.Add(new GameStats(game.Slug, game.Name, game.MaxGuesses, mine.Count, mine.Count(r => r.Solved), current, best, distribution, league, totalPoints));
        }
        return stats;
    }

    /// <summary>This player's latest finished dailies across every game and league, newest first.</summary>
    public async Task<IReadOnlyList<HistoryEntry>> GetHistoryAsync(string userKey, CancellationToken ct, int limit = HistoryLimit)
    {
        // Finished results are few per player, so sort in memory: SQLite cannot order by a DateTimeOffset.
        var finished = (await db.UserResults.AsNoTracking()
                .Where(r => r.UserKey == userKey && r.CompletedAt != null && r.Puzzle!.Status == PuzzleStatus.Scheduled && r.Puzzle.Date != null)
                .Select(r => new { r.PuzzleId, r.Puzzle!.GameType, League = r.Puzzle.League!.Code, r.Puzzle.Number, Date = r.Puzzle.Date!.Value, Result = r })
                .ToListAsync(ct))
            .OrderByDescending(r => r.Date).ThenByDescending(r => r.Result.CompletedAt)
            .ToList();

        var entries = new List<HistoryEntry>();
        foreach (var r in finished)
        {
            // A game since retired, or a league switched off, drops out of the list.
            if (games.All.FirstOrDefault(g => g.Type == r.GameType) is not { } game || !games.LeaguesOf(game).Contains(r.League)) continue;
            var used = Used(game, ReadGuesses(r.Result));
            entries.Add(new HistoryEntry(game.Slug, game.Name, r.League, r.PuzzleId, r.Number, r.Date, StatusOf(r.Result), used, game.MaxGuesses));
            if (entries.Count == limit) break;
        }
        return entries;
    }

    /// <summary>
    /// Where this player stands on each of today's puzzles, for the home page. Today's puzzles and this player's results
    /// are read in one query each, rather than three for every edition; only an edition with no puzzle yet asks the
    /// scheduler to make one.
    /// </summary>
    public async Task<IReadOnlyList<TodayEntry>> GetTodayAsync(string userKey, CancellationToken ct)
    {
        var today = calendar.Today;
        var puzzles = (await db.Puzzles.AsNoTracking()
                .Where(p => p.Status == PuzzleStatus.Scheduled && p.Date == today)
                .Select(p => new { p.Id, p.GameType, League = p.League!.Code, p.Number })
                .ToListAsync(ct))
            .ToLookup(p => (p.GameType, p.League));
        var ids = puzzles.SelectMany(g => g).Select(p => p.Id).ToList();
        var results = await db.UserResults.AsNoTracking()
            .Where(r => r.UserKey == userKey && ids.Contains(r.PuzzleId))
            .ToDictionaryAsync(r => r.PuzzleId, ct);

        var entries = new List<TodayEntry>();
        foreach (var game in games.All)
        foreach (var league in games.LeaguesOf(game))
        {
            int puzzleId;
            int? number;
            if (puzzles[(game.Type, league)].FirstOrDefault() is { } found)
                (puzzleId, number) = (found.Id, found.Number);
            else if (await scheduler.GetOrCreateDailyAsync(game, today, ct, league) is { } made)
                (puzzleId, number) = (made.Id, made.Number);
            else
            {
                entries.Add(new TodayEntry(game.Slug, game.Name, false, null, GameStatus.New, 0, game.MaxGuesses, league));
                continue;
            }

            results.TryGetValue(puzzleId, out var result);
            // A game that limits misses reports misses here, so "2 of 4" means the same thing as its dots.
            var used = result is null ? 0 : Used(game, ReadGuesses(result));
            entries.Add(new TodayEntry(game.Slug, game.Name, true, number, StatusOf(result), used, game.MaxGuesses, league));
        }
        return entries;
    }

    /// <summary>Longest run of consecutive winning days, and the run that reaches today or yesterday.</summary>
    internal static (int Current, int Best) Streaks(IEnumerable<DateOnly> winDates, DateOnly today)
    {
        var days = winDates.Distinct().OrderBy(d => d).ToList();
        var best = 0;
        var run = 0;
        DateOnly? previous = null;
        foreach (var day in days)
        {
            run = previous is { } p && day.DayNumber == p.DayNumber + 1 ? run + 1 : 1;
            best = Math.Max(best, run);
            previous = day;
        }

        // Today's puzzle may not be played yet, so a run that ended yesterday is still alive.
        var current = previous is { } last && last.DayNumber >= today.DayNumber - 1 ? run : 0;
        return (current, best);
    }

    private GameState BuildState(IGame game, Puzzle puzzle, UserResult? result)
    {
        var guesses = result is null ? [] : ReadGuesses(result);
        var status = StatusOf(result);
        var complete = status is GameStatus.Won or GameStatus.Lost;
        var misses = guesses.Count(g => g.IsMiss);
        var isToday = puzzle.Status == PuzzleStatus.Scheduled && puzzle.Date == calendar.Today;

        return new GameState(
            Game: game.Slug,
            League: puzzle.League?.Code ?? LeagueCodes.Nba,
            PuzzleId: puzzle.Id,
            Number: puzzle.Number,
            Date: puzzle.Date,
            Practice: puzzle.Status == PuzzleStatus.Practice,
            MaxGuesses: game.MaxGuesses,
            Status: status == GameStatus.New ? GameStatus.Playing : status,
            Payload: JsonNode.Parse(puzzle.PayloadJson) ?? new JsonObject(),
            Clues: game.Clues(puzzle, misses, complete),
            Guesses: guesses,
            Answer: complete ? game.Reveal(puzzle) : null,
            NextPuzzleAt: isToday ? calendar.NextPuzzleAt : null,
            GaveUp: result?.GaveUp ?? false);
    }

    /// <summary>Counts a saved guess, and the game's end when this guess finished it.</summary>
    private static void Record(IGame game, Puzzle puzzle, bool correct, UserResult result)
    {
        var practice = puzzle.Status == PuzzleStatus.Practice;
        KnowBallTelemetry.Guesses.Add(1, new("knowball.game", game.Slug), new("knowball.correct", correct));
        if (result.CompletedAt is not null)
            KnowBallTelemetry.GamesFinished.Add(1, new("knowball.game", game.Slug),
                new("knowball.outcome", result.Solved ? "won" : "lost"), new("knowball.practice", practice));
    }

    private static string StatusOf(UserResult? result) => result switch
    {
        null => GameStatus.New,
        { Solved: true } => GameStatus.Won,
        { CompletedAt: not null } => GameStatus.Lost,
        _ => GameStatus.Playing,
    };

    private static List<GuessRecord> ReadGuesses(UserResult result) => GameJson.Read<List<GuessRecord>>(result.GuessesJson);

    private Task<UserResult?> FindResultAsync(int puzzleId, string userKey, CancellationToken ct) =>
        db.UserResults.AsNoTracking().FirstOrDefaultAsync(r => r.PuzzleId == puzzleId && r.UserKey == userKey, ct);

    /// <summary>A puzzle that may be played now: a practice round, or a daily whose day has come.</summary>
    private async Task<Puzzle?> FindPlayableAsync(IGame game, int puzzleId, CancellationToken ct)
    {
        var puzzle = await db.Puzzles.AsNoTracking().Include(p => p.League).FirstOrDefaultAsync(p => p.Id == puzzleId && p.GameType == game.Type, ct);
        return puzzle switch
        {
            { Status: PuzzleStatus.Practice } => puzzle,
            { Status: PuzzleStatus.Scheduled, Date: { } date } when date <= calendar.Today => puzzle,
            _ => null,
        };
    }

    private static GameOutcome<T> UnknownGame<T>() => GameOutcome<T>.NotFound("Unknown game.");

    private static GameOutcome<T> UnknownLeague<T>(IGame game, string? league) =>
        GameOutcome<T>.NotFound($"{game.Name} has no {league?.Trim().ToUpperInvariant()} edition.");
}
