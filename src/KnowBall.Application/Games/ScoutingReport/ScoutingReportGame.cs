using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Domain;

namespace KnowBall.Application.Games.ScoutingReport;

/// <summary>What a player's guess card is compared on, frozen for the answer when the puzzle is made.</summary>
public sealed record ScoutingProfile(
    string? Team,
    string? TeamName,
    string? TeamLogo,
    string? Conference,
    string? Division,
    string? Position,
    int? HeightInches,
    DateOnly? BirthDate,
    string? Number);

/// <param name="League">The league's code; null in puzzles made before the NFL edition, which were all NBA.</param>
/// <param name="FormerTeams">
/// Abbreviations of the teams the answer used to play for, as those franchises are known today (a SuperSonics spell
/// counts as the Thunder). Null in puzzles made before former teams were scored, which keeps their results unchanged.
/// </param>
public sealed record ScoutingSecret(
    int PlayerId, string Name, string? HeadshotUrl, ScoutingProfile Profile, DateOnly AsOf, IReadOnlyList<string>? FormerTeams = null,
    IReadOnlyDictionary<int, ScoutingProfile>? Roster = null, string? League = null);

public sealed record ScoutingFeedback(Clue Team, Clue Conference, Clue Division, Clue Position, Clue Height, Clue Age, Clue Number);

/// <summary>
/// Guess the current player in eight tries. Every guess is compared with the answer on team,
/// conference, division, position, height, age and jersey number. NBA, NFL, MLB and NHL editions; in the NFL
/// the conference is AFC or NFC and a position is close when it is in the same unit; in MLB the conference is the
/// league (AL or NL) and a position is close when it is in the same part of the field; in the NHL the three forward
/// positions are close to each other.
/// </summary>
public sealed class ScoutingReportGame(ITriviaDb db) : IGame
{
    /// <summary>Answers are drawn from this many of the best-known current players.</summary>
    public const int PoolSize = 150;

    public const string GameSlug = "scouting-report";

    public GameType Type => GameType.ScoutingReport;
    public string Slug => GameSlug;
    public string Name => "Scouting Report";
    public int MaxGuesses => 8;
    public bool IsGenerated => true;
    public bool IncludesRetired => false;
    public bool OffersGiveUp => true;
    public IReadOnlyList<string> Leagues => [LeagueCodes.Nba, LeagueCodes.Nfl, LeagueCodes.Mlb, LeagueCodes.Nhl];

    /// <summary>Kickers, punters and long snappers are never the answer, however long their careers.</summary>
    public static readonly string[] NeverAnswers = ["K", "P", "LS"];

    public async Task<GeneratedPuzzle?> GenerateAsync(GenerationContext context, CancellationToken cancellationToken)
    {
        // Only players with every clue filled in make a fair answer.
        var pool = await db.Players.AsNoTracking()
            .Where(p => p.LeagueId == context.League.Id && p.IsActive && p.CurrentTeamId != null
                        && p.BirthDate != null && p.HeightInches != null && p.Position != null && p.JerseyNumber != null)
            .Where(p => !NeverAnswers.Contains(p.Position!))
            .OrderByDescending(p => p.Popularity).ThenBy(p => p.Id)
            .Take(PoolSize)
            .Select(p => new { p.Id, p.Popularity })
            .ToListAsync(cancellationToken);
        if (pool.Count == 0) return null;

        var fresh = pool.Where(p => !context.RecentAnswerIds.Contains(p.Id)).ToList();
        if (fresh.Count == 0) fresh = pool; // a small league runs out; repeating beats having no puzzle

        // Better-known players come up a little more often.
        var answerId = WeightedPick.From(fresh, p => p.Popularity + 10, context.Random).Id;
        var answer = await db.Players.AsNoTracking()
            .Include(p => p.CurrentTeam)
            .Include(p => p.Stints).ThenInclude(s => s.Team!).ThenInclude(t => t.Franchise)
            .FirstAsync(p => p.Id == answerId, cancellationToken);

        var rosterPlayers = await db.Players.AsNoTracking().Include(p => p.CurrentTeam)
            .Where(p => p.LeagueId == context.League.Id && p.IsActive).ToListAsync(cancellationToken);
        var roster = rosterPlayers.ToDictionary(p => p.Id, p => ProfileOf(p));
        var secret = new ScoutingSecret(answer.Id, answer.FullName, answer.HeadshotUrl, ProfileOf(answer), context.AsOf, FormerTeamsOf(answer), roster,
            context.League.Code);
        return new GeneratedPuzzle(answer.Id, "{}", GameJson.Write(secret));
    }

    public async Task<GuessEvaluation> EvaluateAsync(Puzzle puzzle, Player guess, CancellationToken cancellationToken)
    {
        var secret = GameJson.Read<ScoutingSecret>(puzzle.SecretJson);
        var team = guess.CurrentTeamId is { } teamId
            ? await db.Teams.AsNoTracking().FirstOrDefaultAsync(t => t.Id == teamId, cancellationToken)
            : null;

        var profile = guess.Id == secret.PlayerId ? secret.Profile
            : secret.Roster is { } roster && roster.TryGetValue(guess.Id, out var saved) ? saved : ProfileOf(guess, team);
        var feedback = Compare(profile, secret.Profile, secret.AsOf, secret.FormerTeams, secret.League);
        return new GuessEvaluation(guess.Id == secret.PlayerId, GameJson.Node(feedback));
    }

    public JsonNode? Clues(Puzzle puzzle, int misses, bool complete) => new JsonObject { ["rosterSnapshot"] = GameJson.Read<ScoutingSecret>(puzzle.SecretJson).Roster is not null };

    public JsonNode Reveal(Puzzle puzzle)
    {
        var secret = GameJson.Read<ScoutingSecret>(puzzle.SecretJson);
        var p = secret.Profile;
        return new JsonObject
        {
            ["playerId"] = secret.PlayerId,
            ["name"] = secret.Name,
            ["headshotUrl"] = secret.HeadshotUrl,
            ["team"] = p.Team,
            ["teamName"] = p.TeamName,
            ["position"] = p.Position,
            ["height"] = p.HeightInches is { } h ? AttributeComparer.FormatHeight(h) : null,
            ["age"] = p.BirthDate is { } born ? AttributeComparer.AgeOn(born, secret.AsOf) : null,
            ["number"] = p.Number,
        };
    }

    public static ScoutingFeedback Compare(
        ScoutingProfile guess, ScoutingProfile answer, DateOnly asOf, IReadOnlyList<string>? formerTeams = null, string? league = null) => new(
        Team: AttributeComparer.Team(guess.Team, answer.Team, formerTeams, guess.TeamName, guess.TeamLogo),
        Conference: AttributeComparer.Exact(guess.Conference, answer.Conference),
        Division: AttributeComparer.Exact(guess.Division, answer.Division),
        Position: league switch
        {
            LeagueCodes.Nfl => AttributeComparer.FootballPosition(guess.Position, answer.Position),
            LeagueCodes.Mlb => AttributeComparer.BaseballPosition(guess.Position, answer.Position),
            LeagueCodes.Nhl => AttributeComparer.HockeyPosition(guess.Position, answer.Position),
            _ => AttributeComparer.Position(guess.Position, answer.Position),
        },
        Height: AttributeComparer.Height(guess.HeightInches, answer.HeightInches),
        Age: AttributeComparer.Age(guess.BirthDate, answer.BirthDate, asOf),
        Number: AttributeComparer.Number(guess.Number, answer.Number));

    private static ScoutingProfile ProfileOf(Player player) => ProfileOf(player, player.CurrentTeam);

    private static ScoutingProfile ProfileOf(Player player, Team? team) => new(
        team?.Abbreviation, team?.Name, team?.LogoUrl, team?.Conference, team?.Division,
        player.Position, player.HeightInches, player.BirthDate, player.JerseyNumber);

    /// <summary>Every franchise the player has played for apart from the current one.</summary>
    private static List<string> FormerTeamsOf(Player player) => player.Stints
        .Select(s => (s.Team!.Franchise ?? s.Team).Abbreviation)
        .Where(a => !string.Equals(a, player.CurrentTeam?.Abbreviation, StringComparison.OrdinalIgnoreCase))
        .Distinct(StringComparer.OrdinalIgnoreCase)
        .Order(StringComparer.Ordinal)
        .ToList();
}
