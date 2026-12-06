namespace KnowBall.Application.Games.PassItOn;

/// <summary>One player on one team in one season: two players who share a spell were teammates.</summary>
public sealed record Spell(int PlayerId, int TeamId, int Season);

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
    /// One shortest chain from <paramref name="from"/> to <paramref name="to"/>, both included, each step to the
    /// teammate with the highest <paramref name="rank"/> among those still on a shortest path. Null when there is none.
    /// </summary>
    public IReadOnlyList<int>? Path(int from, int to, Func<int, double> rank)
    {
        var toEnd = Distances(to);
        if (!toEnd.TryGetValue(from, out var length)) return null;
        var path = new List<int> { from };
        var current = from;
        for (var left = length; left > 0; left--)
        {
            current = Closer(current, toEnd, rank, new HashSet<int>()) ?? throw new InvalidOperationException("Broken shortest path.");
            path.Add(current);
        }
        return path;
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
