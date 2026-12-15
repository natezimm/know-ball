using System.Collections.Concurrent;

namespace KnowBall.Application.Games.PassItOn;

/// <summary>A league's whole teammate graph and each player's fame, as of one state of the player data.</summary>
/// <param name="Stamp">What the player data looked like when this was built; see <see cref="TeammateGraphCache"/>.</param>
public sealed record LeagueTeammates(string Stamp, TeammateGraph Graph, IReadOnlyDictionary<int, double> Popularity);

/// <summary>
/// Keeps one teammate graph per league for the life of the process. Building one reads every season line and stint in
/// the league, which took up to half a minute on the live site, so it is built once and reused until the player data
/// changes: the importer runs in its own process, so a stamp read from the database (the latest import run and the
/// newest season line and stint) tells when the graph is out of date. Only one build runs at a time.
/// </summary>
public sealed class TeammateGraphCache
{
    private readonly ConcurrentDictionary<int, LeagueTeammates> _byLeague = new();
    private readonly SemaphoreSlim _gate = new(1, 1);

    public async Task<LeagueTeammates> GetAsync(int leagueId, string stamp, Func<CancellationToken, Task<LeagueTeammates>> build, CancellationToken ct)
    {
        if (_byLeague.TryGetValue(leagueId, out var cached) && cached.Stamp == stamp) return cached;
        await _gate.WaitAsync(ct);
        try
        {
            // Another request may have built it while this one waited.
            if (_byLeague.TryGetValue(leagueId, out cached) && cached.Stamp == stamp) return cached;
            var built = await build(ct);
            _byLeague[leagueId] = built;
            return built;
        }
        finally
        {
            _gate.Release();
        }
    }
}
