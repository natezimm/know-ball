namespace KnowBall.Application.Games.PassItOn;

/// <summary>One player on one team in one season: two players who share a spell were teammates.</summary>
public sealed record Spell(int PlayerId, int TeamId, int Season);

/// <summary>A league's whole teammate graph and each player's fame, kept in <see cref="LeagueCache"/>.</summary>
public sealed record LeagueTeammates(TeammateGraph Graph, IReadOnlyDictionary<int, double> Popularity);

/// <summary>
/// Who played with whom, built from team-season spells. Players are joined through the team-seasons they share, so a
/// breadth-first search over it finds the fewest teammate links between any two players.
/// </summary>
public sealed class TeammateGraph
{
    private readonly Dictionary<int, List<(int TeamId, int Season)>> _spellsOf = [];
    private readonly Dictionary<(int TeamId, int Season), List<int>> _rosters = [];

    public TeammateGraph(IEnumerable<Spell> spells)
    {
        foreach (var spell in spells.Distinct())
        {
            var key = (spell.TeamId, spell.Season);
            if (!_rosters.TryGetValue(key, out var roster)) _rosters[key] = roster = [];
            roster.Add(spell.PlayerId);
            if (!_spellsOf.TryGetValue(spell.PlayerId, out var mine)) _spellsOf[spell.PlayerId] = mine = [];
            mine.Add(key);
        }
        // Newest first, so a pair who played together more than once is linked by their latest season.
        foreach (var mine in _spellsOf.Values) mine.Sort((a, b) => b.Season != a.Season ? b.Season.CompareTo(a.Season) : a.TeamId.CompareTo(b.TeamId));
    }

    public bool Contains(int playerId) => _spellsOf.ContainsKey(playerId);

    /// <summary>The team-seasons a player played, newest first.</summary>
    public IReadOnlyList<(int TeamId, int Season)> SpellsOf(int playerId) =>
        _spellsOf.TryGetValue(playerId, out var mine) ? mine : [];

    public IReadOnlyList<int> Roster((int TeamId, int Season) key) => _rosters.TryGetValue(key, out var roster) ? roster : [];

    /// <summary>The latest team-season the two shared, or null if they never played together.</summary>
    public (int TeamId, int Season)? Shared(int a, int b)
    {
        if (a == b || !_spellsOf.TryGetValue(b, out var theirs)) return null;
        var set = theirs.ToHashSet();
        foreach (var spell in SpellsOf(a))
            if (set.Contains(spell)) return spell;
        return null;
    }

    /// <summary>How many teammate links each player is from <paramref name="from"/>; players it cannot reach are left out.</summary>
    public Dictionary<int, int> Distances(int from)
    {
        var distance = new Dictionary<int, int>();
        if (!Contains(from)) return distance;
        var seen = new HashSet<(int, int)>();
        var queue = new Queue<int>();
        distance[from] = 0;
        queue.Enqueue(from);
        while (queue.Count > 0)
        {
            var player = queue.Dequeue();
            var next = distance[player] + 1;
            foreach (var spell in _spellsOf[player])
            {
                // A roster is walked once: everyone on it is one link from whoever reached it first.
                if (!seen.Add(spell)) continue;
                foreach (var mate in _rosters[spell])
                {
                    if (distance.ContainsKey(mate)) continue;
                    distance[mate] = next;
                    queue.Enqueue(mate);
                }
            }
        }
        return distance;
    }

    /// <summary>
    /// One shortest chain from <paramref name="from"/> to <paramref name="to"/>, both included, or null when there is
    /// none. Among the shortest chains it takes the one whose least-known middle player ranks highest by
    /// <paramref name="rank"/>, then the one whose middle players rank highest in total, so the answer runs through
    /// names people know rather than one famous first step and an obscure rest. Ties go to lower ids, step by step.
    /// </summary>
    public IReadOnlyList<int>? Path(int from, int to, Func<int, double> rank)
    {
        var toEnd = Distances(to);
        if (!toEnd.TryGetValue(from, out var length)) return null;
        if (length == 0) return [from];
        var fromStart = Distances(from);
        // Layer k holds everyone k links from the start on some shortest chain.
        var layers = new List<int>[length + 1];
        for (var k = 0; k <= length; k++) layers[k] = [];
        foreach (var (player, d) in fromStart)
            if (d <= length && toEnd.TryGetValue(player, out var rest) && d + rest == length) layers[d].Add(player);

        // First the best a chain can do for its least-known middle player, then the best total among chains that do
        // that well. One pass that keeps a single best onward chain per player could drop a better total behind a shared
        // weak player, so the two are worked out apart.
        var floor = Onward(layers, toEnd, to, rank, double.MinValue, (onward, own) => Math.Min(onward, own), double.MaxValue);
        var best = Onward(layers, toEnd, to, rank, floor.TryGetValue(from, out var f) ? f.Score : double.MinValue, (onward, own) => onward + own, 0);

        var path = new List<int> { from };
        for (var current = from; current != to; path.Add(current))
            current = best.TryGetValue(current, out var step) && step.Next >= 0 ? step.Next : throw new InvalidOperationException("Broken shortest path.");
        return path;
    }

    /// <summary>
    /// For each player on a shortest chain, the best score of a chain onward to <paramref name="to"/> over its middle
    /// players (the player itself included, the start left out), and the next player on it. Middle players ranked under
    /// <paramref name="minRank"/> are left out. Ties go to the lower id.
    /// </summary>
    private Dictionary<int, (double Score, int Next)> Onward(List<int>[] layers, IReadOnlyDictionary<int, int> toEnd, int to,
        Func<int, double> rank, double minRank, Func<double, double, double> add, double atEnd)
    {
        var length = layers.Length - 1;
        var best = new Dictionary<int, (double Score, int Next)> { [to] = (atEnd, -1) };
        for (var k = length - 1; k >= 0; k--)
        {
            foreach (var player in layers[k])
            {
                if (k > 0 && rank(player) < minRank) continue;
                (double Score, int Next)? choice = null;
                foreach (var mate in MatesOf(player))
                {
                    if (!best.TryGetValue(mate, out var onward) || toEnd[mate] != length - k - 1) continue;
                    if (choice is null || onward.Score > choice.Value.Score || (onward.Score == choice.Value.Score && mate < choice.Value.Next))
                        choice = (onward.Score, mate);
                }
                if (choice is { } c) best[player] = (k == 0 ? c.Score : add(c.Score, rank(player)), c.Next);
            }
        }
        return best;
    }

    private IEnumerable<int> MatesOf(int player)
    {
        var seen = new HashSet<int> { player };
        foreach (var spell in SpellsOf(player))
        foreach (var mate in _rosters[spell])
            if (seen.Add(mate)) yield return mate;
    }

    /// <summary>
    /// The best-ranked teammate of <paramref name="player"/> one link nearer the target than it is, by the distances to
    /// the target; null when there is none or the target cannot be reached. <paramref name="skip"/> is never chosen.
    /// </summary>
    public int? Closer(int player, IReadOnlyDictionary<int, int> toTarget, Func<int, double> rank, IReadOnlySet<int> skip) =>
        CloserVia(player, toTarget, rank, skip)?.Mate;

    /// <summary>As <see cref="Closer"/>, with the team-season the two shared.</summary>
    public (int Mate, (int TeamId, int Season) Via)? CloserVia(int player, IReadOnlyDictionary<int, int> toTarget, Func<int, double> rank, IReadOnlySet<int> skip)
    {
        if (!toTarget.TryGetValue(player, out var mine) || mine == 0) return null;
        (int Mate, (int, int) Via)? best = null;
        var bestRank = double.MinValue;
        foreach (var spell in SpellsOf(player))
        foreach (var mate in _rosters[spell])
        {
            if (mate == player || skip.Contains(mate) || !toTarget.TryGetValue(mate, out var theirs) || theirs != mine - 1) continue;
            var score = rank(mate);
            // Ties go to the lower id so the same graph always gives the same answer.
            if (best is null || score > bestRank || (score == bestRank && mate < best.Value.Mate))
            {
                best = (mate, spell);
                bestRank = score;
            }
        }
        return best;
    }
}
