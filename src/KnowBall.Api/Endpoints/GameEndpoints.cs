using System.Text.RegularExpressions;
using KnowBall.Application.Games;
using KnowBall.Application.Games.BackOfTheCard;
using KnowBall.Application.Games.BornAndRaised;
using KnowBall.Application.Games.HomeField;
using KnowBall.Application.Games.BothBenches;
using KnowBall.Application.Games.CareerPath;
using KnowBall.Application.Games.DraftClass;
using KnowBall.Application.Games.LetterJacket;
using KnowBall.Application.Games.ScoutingReport;
using KnowBall.Application.Games.PassItOn;
using KnowBall.Application.Games.TeamPhoto;
using KnowBall.Application.Games.TrophyRoom;
using KnowBall.Application.Games.WhoHadMore;
using KnowBall.Application.Games.WrongLocker;

namespace KnowBall.Api.Endpoints;

/// <summary>
/// The daily games. Every request names its player with an <c>X-Anon-Id</c> header: a random id
/// the browser makes up once and keeps. Responses never carry a puzzle's answer until that
/// player has finished it.
/// </summary>
public static partial class GameEndpoints
{
    public const string AnonHeader = "X-Anon-Id";

    // Named in the route so "/api/{game}/..." cannot swallow other endpoints.
    private const string Game = "{game:regex(^(" + LetterJacketDailyGame.GameSlug + "|" + ScoutingReportGame.GameSlug + "|" + CareerPathGame.GameSlug + "|" + BackOfTheCardGame.GameSlug + "|" + TeamPhotoGame.GameSlug + "|" + PassItOnGame.GameSlug + "|" + TrophyRoomGame.GameSlug + "|" + WrongLockerGame.GameSlug + "|" + DraftClassGame.GameSlug + "|" + BornAndRaisedGame.GameSlug + "|" + WhoHadMoreGame.GameSlug + "|" + HomeFieldGame.GameSlug + "|" + BothBenchesGame.GameSlug + ")$)}";

    public static IEndpointRouteBuilder MapGames(this IEndpointRouteBuilder api)
    {
        var games = api.MapGroup("").PausedWhenOff();

        games.MapGet($"/{Game}/daily", (string game, string? league, HttpContext http, GameService service, CancellationToken ct) =>
                WithPlayer(http, async user => Respond(await service.GetDailyAsync(game, user, ct, league))))
            .WithName("DailyPuzzle")
            .WithSummary("Today's puzzle with this player's progress, for ?league=nba (the default), nfl, mlb or nhl. The answer is absent until the game is over.");

        games.MapGet($"/{Game}/puzzles/{{puzzleId:int}}", (string game, int puzzleId, HttpContext http, GameService service, CancellationToken ct) =>
                WithPlayer(http, async user => Respond(await service.GetPuzzleAsync(game, puzzleId, user, ct))))
            .WithName("PuzzleById")
            .WithSummary("A past daily or a practice round, with this player's progress.");

        games.MapPost($"/{Game}/{{puzzleId:int}}/guess", (string game, int puzzleId, GuessRequest? request, HttpContext http, GameService service, CancellationToken ct) =>
                WithPlayer(http, async user => request switch
                {
                    { Place: { } place } => Respond(await service.GuessPlaceAsync(game, puzzleId, place, user, ct, request.RequestId)),
                    { State: { } state } => Respond(await service.GuessPlaceAsync(game, puzzleId, state, user, ct, request.RequestId)),
                    { Square: { } square, PlayerId: { } named } => Respond(await service.GuessSquareAsync(game, puzzleId, square, named, user, ct, request.RequestId)),
                    { Word: { } word } => Respond(await service.GuessWordAsync(game, puzzleId, word, user, ct, request.RequestId)),
                    { Pick: { } pick } => Respond(await service.GuessPlaceAsync(game, puzzleId, pick, user, ct, request.RequestId)),
                    { PlayerId: { } playerId } => Respond(await service.GuessAsync(game, puzzleId, playerId, user, ct, request.RequestId)),
                    _ => Error(GameFailure.Invalid, "Pick a player from the list."),
                }))
            .RequireRateLimiting(RateLimits.GamePlay)
            .WithName("SubmitGuess")
            .WithSummary("Guess a player; in Born and Raised a state or province by code (\"place\": \"IL\"); in Home Field a pin as latitude,longitude (\"place\": \"40.81,-74.07\"); in Who Had More a side of the matchup (\"pick\": \"A\" or \"B\"); in Letter Jacket a word (\"word\": \"dunks\"); in Both Benches a player for a square (\"square\": 0-8). Returns the puzzle with the new guess judged.");

        games.MapGet($"/{BothBenchesGame.GameSlug}/{{puzzleId:int}}/crowd", (int puzzleId, HttpContext http, BothBenchesCrowd crowd, CancellationToken ct) =>
                WithPlayer(http, async user => Respond(await crowd.GetAsync(puzzleId, user, ct))))
            // The route has no {game} value, so the pause filter is told which game this is.
            .PausedWhenOff(BothBenchesGame.GameSlug)
            .WithName("BothBenchesCrowd")
            .WithSummary("Both Benches: what every other finished grid named in each square, and how rare this player's names were. Only once this player has finished the grid.");

        games.MapPost($"/{Game}/{{puzzleId:int}}/order", (string game, int puzzleId, OrderRequest? request, HttpContext http, GameService service, CancellationToken ct) =>
                WithPlayer(http, async user => request?.Order is { } order
                    ? Respond(await service.SubmitOrderAsync(game, puzzleId, order, user, ct, request.RequestId))
                    : Error(GameFailure.Invalid, "Put every player in this puzzle in order.")))
            .RequireRateLimiting(RateLimits.GamePlay)
            .WithName("SubmitOrder")
            .WithSummary("Submit an order of the puzzle's players, in a game played that way (Draft Class). Returns the puzzle with the try judged.");

        games.MapPost($"/{Game}/{{puzzleId:int}}/hint", (string game, int puzzleId, HintRequest? request, HttpContext http, GameService service, CancellationToken ct) =>
                WithPlayer(http, async user => request?.Type is { } type
                    ? Respond(await service.WordHintAsync(game, puzzleId, type, user, ct, request.RequestId))
                    : Respond(await service.HintAsync(game, puzzleId, user, ct, request?.RequestId))))
            .RequireRateLimiting(RateLimits.GamePlay)
            .WithName("TakeHint")
            .WithSummary("Spend one guess (one miss in Team Photo and Trophy Room) on a hint, in Career Path, Back of the Card, Trophy Room and Team Photo. Never on the last guess. In Letter Jacket, name the hint (\"type\": \"category\" or \"letter\"); those are free.");

        games.MapPost($"/{Game}/{{puzzleId:int}}/give-up", (string game, int puzzleId, HttpContext http, GameService service, CancellationToken ct) =>
                WithPlayer(http, async user => Respond(await service.GiveUpAsync(game, puzzleId, user, ct))))
            .RequireRateLimiting(RateLimits.GamePlay)
            .WithName("GiveUp")
            .WithSummary("End the round as a loss and see the answer. Counts as a loss for streaks and stats. Not in Wrong Locker, Draft Class, Born and Raised, Who Had More or Home Field.");

        games.MapPost($"/{Game}/practice", (string game, string? league, HttpContext http, GameService service, CancellationToken ct) =>
                WithPlayer(http, async _ => Respond(await service.StartPracticeAsync(game, ct, league))))
            .RequireRateLimiting(RateLimits.GamePractice)
            .TakesPracticeTurn()
            .WithName("StartPractice")
            .WithSummary("Start a practice round: a fresh puzzle that is not counted in stats.");

        games.MapGet($"/{Game}/archive", (string game, string? league, HttpContext http, GameService service, CancellationToken ct) =>
                WithPlayer(http, async user => Respond(await service.GetArchiveAsync(game, user, ct, league))))
            .WithName("PuzzleArchive")
            .WithSummary("Past daily puzzles, newest first, with how this player did on each.");

        api.MapGet("/me/stats", (HttpContext http, GameService service, CancellationToken ct) =>
                WithPlayer(http, async user => Results.Ok(await service.GetStatsAsync(user, ct))))
            .WithName("MyStats")
            .WithSummary("Played, wins, streaks and guess distribution for each daily game.");

        api.MapGet("/me/history", (HttpContext http, GameService service, CancellationToken ct) =>
                WithPlayer(http, async user => Results.Ok(await service.GetHistoryAsync(user, ct))))
            .WithName("MyHistory")
            .WithSummary("This player's latest finished daily puzzles across every game and league, newest first.");

        api.MapGet("/me/today", (HttpContext http, GameService service, CancellationToken ct) =>
                WithPlayer(http, async user => Results.Ok(await service.GetTodayAsync(user, ct))))
            .WithName("MyToday")
            .WithSummary("Where this player stands on each of today's puzzles.");

        return api;
    }

    private static Task<IResult> WithPlayer(HttpContext http, Func<string, Task<IResult>> handle)
    {
        var id = http.Request.Headers[AnonHeader].ToString();
        return AnonId().IsMatch(id)
            ? handle(id)
            : Task.FromResult(Error(GameFailure.Invalid, $"Send your player id in the {AnonHeader} header."));
    }

    private static IResult Respond<T>(GameOutcome<T> outcome) =>
        outcome.Ok ? Results.Ok(outcome.Result) : Error(outcome.Failure, outcome.Error);

    internal static IResult Error(GameFailure failure, string? error) =>
        Results.Json(new ApiError(error ?? "Request failed"), statusCode: failure switch
        {
            GameFailure.NotFound => StatusCodes.Status404NotFound,
            GameFailure.Conflict => StatusCodes.Status409Conflict,
            _ => StatusCodes.Status400BadRequest,
        });

    [GeneratedRegex("^[A-Za-z0-9-]{8,64}$")]
    private static partial Regex AnonId();

    private sealed record GuessRequest(int? PlayerId, Guid? RequestId = null, string? State = null, string? Word = null, string? Pick = null, string? Place = null, int? Square = null);

    private sealed record OrderRequest(int[]? Order, Guid? RequestId = null);

    private sealed record HintRequest(Guid? RequestId = null, string? Type = null);
}
