using KnowBall.Application.Games.CareerPath;
using KnowBall.Application.Text;
using KnowBall.Domain;

namespace KnowBall.UnitTests;

/// <summary>The NFL's record lists every school a player went to, the one he left for the league first.</summary>
public class CollegesTests
{
    [Theory]
    [InlineData("Oklahoma; Alabama", "Oklahoma")]
    [InlineData("Tennessee; Hutchinson CC; Alabama", "Tennessee")]
    [InlineData("Kentucky", "Kentucky")]
    [InlineData(" ; ", null)]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void The_school_a_player_is_known_by_is_the_last_he_played_for(string? record, string? expected) =>
        Assert.Equal(expected, Colleges.Main(record));

    [Fact]
    public void Every_school_counts_when_players_are_compared() =>
        Assert.Equal(["Oklahoma", "Alabama"], Colleges.All("Oklahoma; Alabama"));

    [Fact]
    public void A_hint_names_one_school()
    {
        var hints = CareerPathGame.HintsFor(new Player { FullName = "Jalen Hurts", College = "Oklahoma; Alabama" }, "nfl");
        Assert.Equal(("College", "Oklahoma"), (hints[2].Label, hints[2].Value));
    }

    /// <summary>The MLB's draft records write one school several ways, so its players looked like strangers.</summary>
    [Theory]
    [InlineData("Louisiana State", "LSU")]
    [InlineData("Southern California", "USC")]
    [InlineData("UC Berkeley", "California")]
    [InlineData("University of California-Berkeley", "California")]
    [InlineData("U Missouri Columbia", "Missouri")]
    [InlineData("Texas Christian", "TCU")]
    [InlineData("Miama Dade CC", "Miami Dade CC")]
    [InlineData("Howard College ", "Howard College")]
    [InlineData("Missouri State", "Missouri State")]
    [InlineData("N/A", null)]
    [InlineData("No School", null)]
    public void One_school_has_one_name(string record, string? expected) => Assert.Equal(expected, Colleges.Main(record));

    [Fact]
    public void A_school_under_two_names_counts_once() =>
        Assert.Equal(["LSU"], Colleges.All("LSU; Louisiana State"));

    [Theory]
    [InlineData("Harry Ells HS (Richmond, CA)", "High school")]
    [InlineData("Hamilton (AZ) HS", "High school")]
    [InlineData("HSU", "College")]
    [InlineData("Texas", "College")]
    public void A_high_school_is_not_called_a_college(string school, string label)
    {
        var hints = CareerPathGame.HintsFor(new Player { FullName = "Willie McGee", College = school }, "mlb");
        Assert.Equal((label, school), (hints[2].Label, hints[2].Value));
    }
}
