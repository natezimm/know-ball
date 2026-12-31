using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;

namespace KnowBall.Application.Games;

/// <summary>
/// Keeps what a game works out from a whole league (Pass It On's teammate graph, Both Benches' rosters) for the life of
/// the process. Reading a league's season lines for every round took up to half a minute on the live site, so each is
/// built once and reused until the player data changes. The importer runs in its own process, so a stamp read from the
/// database tells when that is. Each name builds one league at a time, and never waits for another name's build, so a
/// guess in Pass It On is not held up by someone's practice round in another game.
/// Keep what is stored small: it stays in memory for every league.
/// </summary>
public sealed class LeagueCache
{
    private readonly ConcurrentDictionary<(string Name, int LeagueId), (string Stamp, object Value)> _kept = new();
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _gates = new();

    /// <param name="name">What is kept, such as "pass-it-on"; each name always holds the same type.</param>
    public async Task<T> GetAsync<T>(ITriviaDb db, string name, int leagueId, Func<CancellationToken, Task<T>> build, CancellationToken ct) where T : class =>
        await GetAsync(name, leagueId, await StampAsync(db, ct), build, ct);

    internal async Task<T> GetAsync<T>(string name, int leagueId, string stamp, Func<CancellationToken, Task<T>> build, CancellationToken ct) where T : class
    {
        var key = (name, leagueId);
        if (_kept.TryGetValue(key, out var kept) && kept.Stamp == stamp) return (T)kept.Value;
        var gate = _gates.GetOrAdd(name, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(ct);
        try
        {
            // Another request may have built it while this one waited.
            if (_kept.TryGetValue(key, out kept) && kept.Stamp == stamp) return (T)kept.Value;
            // Finished even if the visitor who started it leaves, since others may be waiting for it.
            var built = await build(CancellationToken.None);
            _kept[key] = (stamp, built);
            return built;
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>
    /// Changes whenever the player data does: every import adds a run when it starts and finishes it at the end, and new
    /// players, season lines and stints get new ids. The count of finished runs matters because an import also corrects
    /// rows in place, which changes no id: anything built while a run was still going is rebuilt once that run finishes.
    /// The id parts are the largest key of their table, which the database reads from the index without a scan; the
    /// run table holds a few rows a night.
    /// </summary>
    private static async Task<string> StampAsync(ITriviaDb db, CancellationToken ct)
    {
        var run = await db.ImportRuns.MaxAsync(r => (int?)r.Id, ct) ?? 0;
        var finished = await db.ImportRuns.CountAsync(r => r.FinishedAt != null, ct);
        var player = await db.Players.MaxAsync(p => (int?)p.Id, ct) ?? 0;
        var line = await db.PlayerSeasonStats.MaxAsync(s => (int?)s.Id, ct) ?? 0;
        var stint = await db.PlayerTeamStints.MaxAsync(s => (int?)s.Id, ct) ?? 0;
        return $"{run}:{finished}:{player}:{line}:{stint}";
    }
}
