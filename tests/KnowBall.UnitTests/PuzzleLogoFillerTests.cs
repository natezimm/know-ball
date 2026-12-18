using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using KnowBall.Application.Games;
using KnowBall.Application.Games.CareerPath;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

public class PuzzleLogoFillerTests : IDisposable
{
    private readonly TestDb _db = new();

    public void Dispose() => _db.Dispose();

    [Fact]
    public async Task A_queued_puzzle_gets_the_logo_its_old_team_name_has_now_and_keeps_everything_else()
    {
        int career, photo, practice;
        using (var ctx = _db.NewContext())
        {
            var nhl = new League { Code = "nhl", Name = "NHL", Sport = "Hockey" };
            var nfl = new League { Code = "nfl", Name = "NFL", Sport = "Football" };
            ctx.Teams.AddRange(
                new Team { League = nhl, ExternalId = "PHX", Abbreviation = "PHX", City = "Phoenix", Name = "Coyotes", LogoUrl = "https://logos/PHX.svg" },
                new Team { League = nhl, ExternalId = "DAL", Abbreviation = "DAL", City = "Dallas", Name = "Stars", LogoUrl = "https://logos/DAL.svg" },
                new Team { League = nfl, ExternalId = "OAK", Abbreviation = "OAK", City = "Oakland", Name = "Raiders", LogoUrl = "https://logos/LV.png" },
                // A Phoenix in another league must not lend its logo.
                new Team { League = nfl, ExternalId = "PHO", Abbreviation = "PHX", City = "Phoenix", Name = "Coyotes", LogoUrl = "https://logos/wrong.png" });
            await ctx.SaveChangesAsync();

            // Career Path, as queued before the Coyotes had a logo: the stop names the team in full.
            var stops = new CareerPayload([
                new CareerStop("Dallas Stars", "DAL", "https://logos/DAL-old.svg", 2005, 2010, 5),
                new CareerStop("Phoenix Coyotes", "PHX", null, 2010, 2012, 2),
            ]);
            var careerPuzzle = Daily(nhl, GameType.CareerPath, GameJson.Write(stops), "{\"answer\":\"PHX\"}");
            // Team Photo names its team by city and nickname.
            var photoPuzzle = Daily(nfl, GameType.TeamPhoto, """{"team":{"city":"Oakland","name":"Raiders","abbreviation":"OAK"},"slots":[]}""", "{}");
            // Hints shown later keep their team in the secret (Trophy Room's winners).
            photoPuzzle.SecretJson = """{"answers":[7],"hints":[{"team":{"city":"Oakland","name":"Raiders","abbreviation":"OAK"}}]}""";
            var practicePuzzle = Daily(nhl, GameType.CareerPath, GameJson.Write(stops), "{}");
            practicePuzzle.Date = null;
            practicePuzzle.Status = PuzzleStatus.Practice;
            ctx.Puzzles.AddRange(careerPuzzle, photoPuzzle, practicePuzzle);
            await ctx.SaveChangesAsync();
            (career, photo, practice) = (careerPuzzle.Id, photoPuzzle.Id, practicePuzzle.Id);
        }

        int changed;
        using (var ctx = _db.NewContext()) changed = await new PuzzleLogoFiller(ctx).FillAsync(CancellationToken.None);

        using var check = _db.NewContext();
        var puzzles = await check.Puzzles.AsNoTracking().ToDictionaryAsync(p => p.Id);
        Assert.Equal(2, changed);

        var careerStops = JsonNode.Parse(puzzles[career].PayloadJson)!["stops"]!.AsArray();
        Assert.Equal("https://logos/PHX.svg", careerStops[1]!["logoUrl"]!.GetValue<string>());
        // A logo already there stays as it was.
        Assert.Equal("https://logos/DAL-old.svg", careerStops[0]!["logoUrl"]!.GetValue<string>());
        Assert.Equal("{\"answer\":\"PHX\"}", puzzles[career].SecretJson);

        Assert.Equal("https://logos/LV.png", JsonNode.Parse(puzzles[photo].PayloadJson)!["team"]!["logoUrl"]!.GetValue<string>());
        Assert.Equal(
            """{"answers":[7],"hints":[{"team":{"city":"Oakland","name":"Raiders","abbreviation":"OAK","logoUrl":"https://logos/LV.png"}}]}""",
            puzzles[photo].SecretJson);
        // Practice rounds are made fresh, so they are left alone.
        Assert.Null(JsonNode.Parse(puzzles[practice].PayloadJson)!["stops"]![1]!["logoUrl"]);

        // A second pass has nothing left to do.
        using var again = _db.NewContext();
        Assert.Equal(0, await new PuzzleLogoFiller(again).FillAsync(CancellationToken.None));
    }

    private static Puzzle Daily(League league, GameType game, string payload, string secret) => new()
    {
        League = league, GameType = game, Status = PuzzleStatus.Scheduled, Date = new DateOnly(2026, 12, 20),
        PayloadJson = payload, SecretJson = secret, CreatedAt = DateTimeOffset.UnixEpoch,
    };
}
