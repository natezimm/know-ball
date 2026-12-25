using System.Text.RegularExpressions;

namespace KnowBall.Application.Text;

/// <summary>
/// The schools on a player's record. The NFL's names every school a transfer went to, the one he left for the league
/// first: "Oklahoma; Alabama". The other leagues name one. The MLB's comes from the draft, which writes one school
/// several ways and gives the high school of a player drafted out of one.
/// </summary>
public static partial class Colleges
{
    /// <summary>What a record says when there is no school to name.</summary>
    private static readonly HashSet<string> Blank = new(StringComparer.OrdinalIgnoreCase) { "NA", "N/A", "None", "No School", "No College" };

    /// <summary>One school under the names a single league's records give it, by the name fans use.</summary>
    private static readonly Dictionary<string, string> Names = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Alabama - Tuscaloosa"] = "Alabama",
        ["Alabama - Birmingham"] = "UAB",
        ["Alabama-Birmingham"] = "UAB",
        ["Arkansas Fayetteville"] = "Arkansas",
        ["U Arkansas Fayetteville"] = "Arkansas",
        ["Brigham Young"] = "BYU",
        ["Cal Poly San Luis Obispo"] = "Cal Poly",
        ["Cal St Long Beach"] = "Long Beach State",
        ["Cal State - Long Beach"] = "Long Beach State",
        ["Cal State Long Beach"] = "Long Beach State",
        ["California State - Long Beach"] = "Long Beach State",
        ["Indain River CC"] = "Indian River CC",
        ["Louisiana - Lafayette"] = "Louisiana",
        ["Louisiana-Lafayette"] = "Louisiana",
        ["University of Louisiana - Lafayette"] = "Louisiana",
        ["University of Louisiana at Lafayette"] = "Louisiana",
        ["University of Southwest Louisiana"] = "Louisiana",
        ["Louisiana State"] = "LSU",
        ["Memphis State University"] = "Memphis",
        ["University of Memphis"] = "Memphis",
        ["Miama Dade CC"] = "Miami Dade CC",
        ["Mississippi"] = "Ole Miss",
        ["Missouri Columbia"] = "Missouri",
        ["U Missouri Columbia"] = "Missouri",
        ["U Missouri Columbia, MO"] = "Missouri",
        ["Southwest Missouri St U (MO)"] = "Missouri State",
        ["Southwest Missouri State University"] = "Missouri State",
        ["Nebraska Lincoln"] = "Nebraska",
        ["Nevada - Las Vegas"] = "UNLV",
        ["Nevada - Reno"] = "Nevada",
        ["NC State"] = "North Carolina State",
        ["UNC Chapel Hill"] = "North Carolina",
        ["South Carolina Columbia"] = "South Carolina",
        ["U South Carolina Columbia, SC"] = "South Carolina",
        ["Southern California"] = "USC",
        ["Texas Christian"] = "TCU",
        ["UC Berkeley"] = "California",
        ["University of California-Berkeley"] = "California",
        ["University of California - Davis"] = "UC Davis",
        ["University of California - Irvine"] = "UC Irvine",
        ["University of California - Riverside"] = "UC Riverside",
        ["Virginia Commonwealth"] = "VCU",
    };

    /// <summary>Every school on the record, the last one he played for first, each once and by one name.</summary>
    public static IReadOnlyList<string> All(string? record) =>
        (record ?? "").Split(';', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries)
            .Where(school => !Blank.Contains(school))
            .Select(school => Names.GetValueOrDefault(school, school))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();

    /// <summary>The school a player is known by, the one he went to the league from; null when none is on record.</summary>
    public static string? Main(string? record) => All(record) is [var first, ..] ? first : null;

    /// <summary>"Harry Ells HS (Richmond, CA)" and "Hamilton (AZ) HS" are high schools.</summary>
    public static bool IsHighSchool(string school) => HighSchool().IsMatch(school);

    [GeneratedRegex(@"\bHS\b")]
    private static partial Regex HighSchool();
}
