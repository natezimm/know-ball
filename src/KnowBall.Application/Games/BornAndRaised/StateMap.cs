using System.Reflection;
using System.Text.Json;

namespace KnowBall.Application.Games.BornAndRaised;

/// <summary>One state, DC or Canadian province: its outline in longitude and latitude, the middle of its largest piece and the places it borders.</summary>
public sealed record MapState(string Code, string Name, double[] Middle, IReadOnlyList<string> Neighbours, double[][][][] Polygons);

/// <summary>
/// The fifty states and DC from the Census Bureau's cartographic boundaries (public domain), made by
/// web/know-ball/scripts/build-born-and-raised-map.mjs. Says which state a birthplace is in, and how far and which way
/// a guessed state is from it. <see cref="NorthAmerica"/> adds Canada's provinces and territories from Natural Earth
/// (public domain), made by build-born-and-raised-nhl-map.mjs, for the NHL edition.
/// </summary>
public sealed class StateMap
{
    private const double EarthMiles = 3958.8;
    /// <summary>A coastal birthplace can sit just off the simplified outline; one this close to a state counts as in it.</summary>
    public const double CoastMiles = 15;

    private static readonly Lazy<StateMap> Shared = new(() => new StateMap(Read("states.json")));
    private static readonly Lazy<StateMap> Continent = new(LoadNorthAmerica);

    /// <summary>The postal codes of Canada's ten provinces and three territories.</summary>
    private static readonly HashSet<string> Provinces = ["AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT"];
    private static readonly string[] Compass = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];

    private readonly Dictionary<string, MapState> _byCode;

    public StateMap(IReadOnlyList<MapState> states)
    {
        States = states;
        _byCode = states.ToDictionary(s => s.Code, StringComparer.OrdinalIgnoreCase);
    }

    /// <summary>The fifty states and DC.</summary>
    public static StateMap Instance => Shared.Value;

    /// <summary>The states, DC and Canada's provinces and territories, with neighbours across the border.</summary>
    public static StateMap NorthAmerica => Continent.Value;

    /// <summary>Whether a code is one of Canada's provinces or territories.</summary>
    public static bool IsProvince(string code) => Provinces.Contains(code);

    public IReadOnlyList<MapState> States { get; }

    public MapState? this[string code] => _byCode.GetValueOrDefault(code);

    /// <summary>The state a point is in, or within <see cref="CoastMiles"/> of; null for a point outside the map.</summary>
    /// <param name="country">
    /// The country on record, "Canada" or "USA", to look only among its provinces or states; so a town on a border river
    /// such as Windsor, which a simplified outline can put on the wrong bank, stays in its own country. Null looks everywhere.
    /// </param>
    public MapState? Find(double latitude, double longitude, string? country = null)
    {
        var states = country switch
        {
            "Canada" => States.Where(s => IsProvince(s.Code)).ToList(),
            "USA" => States.Where(s => !IsProvince(s.Code)).ToList(),
            _ => States,
        };
        foreach (var state in states)
        {
            if (state.Polygons.Any(p => Inside(p, longitude, latitude))) return state;
        }

        MapState? nearest = null;
        var best = CoastMiles;
        foreach (var state in states)
        {
            foreach (var ring in state.Polygons.Select(p => p[0]))
            {
                for (int i = 0, j = ring.Length - 1; i < ring.Length; j = i++)
                {
                    var miles = SegmentMiles(latitude, longitude, ring[j], ring[i]);
                    if (miles >= best) continue;
                    best = miles;
                    nearest = state;
                }
            }
        }
        return nearest;
    }

    /// <summary>Great-circle miles between two points.</summary>
    public static double Miles(double lat1, double lon1, double lat2, double lon2)
    {
        var dLat = Radians(lat2 - lat1);
        var dLon = Radians(lon2 - lon1);
        var a = Math.Pow(Math.Sin(dLat / 2), 2) + Math.Cos(Radians(lat1)) * Math.Cos(Radians(lat2)) * Math.Pow(Math.Sin(dLon / 2), 2);
        return 2 * EarthMiles * Math.Asin(Math.Min(1, Math.Sqrt(a)));
    }

    /// <summary>
    /// Which way to go from the first point to reach the second, to the nearest of eight compass points. It is the
    /// rhumb line, the steady heading a flat map shows, rather than the great circle's first heading, which would send
    /// someone in Maine "west" to reach Florida's latitude.
    /// </summary>
    public static string Direction(double lat1, double lon1, double lat2, double lon2)
    {
        var dLon = Radians(lon2 - lon1);
        var dPsi = Math.Log(Math.Tan(Math.PI / 4 + Radians(lat2) / 2) / Math.Tan(Math.PI / 4 + Radians(lat1) / 2));
        var bearing = (Math.Atan2(dLon, dPsi) * 180 / Math.PI + 360) % 360;
        return Compass[(int)Math.Round(bearing / 45) % 8];
    }

    /// <summary>Even-odd test: inside the outer ring and not inside any hole.</summary>
    private static bool Inside(double[][][] polygon, double x, double y) =>
        InRing(polygon[0], x, y) && !polygon.Skip(1).Any(hole => InRing(hole, x, y));

    private static bool InRing(double[][] ring, double x, double y)
    {
        var inside = false;
        for (int i = 0, j = ring.Length - 1; i < ring.Length; j = i++)
        {
            double xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
            if ((yi > y) != (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    }

    /// <summary>Rough miles from a point to a short edge, on a flat projection around the point: plenty for a coastline check.</summary>
    private static double SegmentMiles(double lat, double lon, double[] a, double[] b)
    {
        var scale = Math.Cos(Radians(lat));
        double ax = (a[0] - lon) * scale, ay = a[1] - lat, bx = (b[0] - lon) * scale, by = b[1] - lat;
        double dx = bx - ax, dy = by - ay;
        var length = dx * dx + dy * dy;
        var t = length == 0 ? 0 : Math.Clamp(-(ax * dx + ay * dy) / length, 0, 1);
        double px = ax + t * dx, py = ay + t * dy;
        return Math.Sqrt(px * px + py * py) * Math.PI / 180 * EarthMiles;
    }

    private static double Radians(double degrees) => degrees * Math.PI / 180;

    private static List<MapState> Read(string file)
    {
        var asm = Assembly.GetExecutingAssembly();
        var name = asm.GetManifestResourceNames().Single(n => n.EndsWith("BornAndRaised.Data." + file, StringComparison.Ordinal));
        using var stream = asm.GetManifestResourceStream(name)!;
        return JsonSerializer.Deserialize<List<MapState>>(stream, GameJson.Options)
               ?? throw new InvalidOperationException($"{file} is empty");
    }

    /// <summary>
    /// The states and provinces together. provinces.json names the states each province borders; here each of those
    /// states names the province back, so Montana borders Alberta whichever of the two is guessed.
    /// </summary>
    private static StateMap LoadNorthAmerica()
    {
        var provinces = Read("provinces.json");
        var states = Read("states.json").Select(state =>
        {
            var across = provinces.Where(p => p.Neighbours.Contains(state.Code)).Select(p => p.Code);
            return state with { Neighbours = state.Neighbours.Concat(across).Order(StringComparer.Ordinal).ToList() };
        });
        return new StateMap([.. states, .. provinces]);
    }
}
