import { GameSlug, GameStats, HistoryEntry, LEAGUE_NAMES, League, MISS_GAMES, MISS_GAME_SWEEPS, NumbersStats } from '../../core/game-api';
import { GAMES, GameRoute } from '../../core/games';
import { LengthStats, WORD_LENGTHS, WordLength } from '../../games/letter-jacket/letter-jacket-stats';

/** One row of a game's breakdown: a league's edition, or a Letter Jacket word length. */
export interface StatLine {
  label: string;
  played: number;
  wins: number;
  currentStreak: number;
  bestStreak: number;
  /** Guesses (misses in Team Photo) in an average solve, or Born and Raised's points in an average day played; null with none yet. */
  average: number | null;
}

/** A game's section on the stats page. */
export interface GameSummary {
  slug: GameRoute;
  name: string;
  /** The totals over every line. */
  total: StatLine;
  lines: StatLine[];
  /** What the average counts, for the note under the table. */
  averageOf: 'guesses' | 'misses' | 'points';
}

export interface Overall {
  played: number;
  wins: number;
  /** Percent of finished puzzles that could be won and were; the quiz has no win, so it sits outside this. */
  winRate: number | null;
  /** The longest run now going in any one game and league. */
  currentStreak: number;
  bestStreak: number;
  /** First-guess solves, full team photos without a miss, and perfect quizzes: the gold cards. */
  gold: number;
  /** The game with the most finished puzzles, when there is one. */
  favorite: string | null;
}

/** A line in the recent results list. */
export interface RecentResult {
  date: string;
  game: string;
  /** "NBA" for a league edition; empty for the quiz. */
  league: string;
  number: number | null;
  outcome: string;
  won: boolean | null;
  link: string | null;
}


/** Games scored in points, whose wins are counted by points: index 0 is 1 point. */
const POINT_GAMES: ReadonlySet<string> = new Set<GameSlug>(['born-and-raised', 'who-had-more']);

/** Solves weighted by how many guesses (or misses) each took, averaged. */
export function averageSolve(distribution: number[], countsMisses = false): number | null {
  const solves = distribution.reduce((a, b) => a + b, 0);
  if (!solves) return null;
  const total = distribution.reduce((sum, n, i) => sum + n * (countsMisses ? i : i + 1), 0);
  return total / solves;
}

export function winRate(line: Pick<StatLine, 'played' | 'wins'>): number | null {
  return line.played ? Math.round((line.wins / line.played) * 100) : null;
}

/** Adds lines into a total: counts summed, streaks the longest of any line, the average weighted by solves (by days played for a points game). */
export function totalOf(label: string, lines: StatLine[], byPlayed = false): StatLine {
  const wins = lines.reduce((s, l) => s + l.wins, 0);
  const played = lines.reduce((s, l) => s + l.played, 0);
  const weight = (l: StatLine) => (byPlayed ? l.played : l.wins);
  const weighted = lines.reduce((s, l) => s + (l.average ?? 0) * weight(l), 0);
  const count = byPlayed ? played : wins;
  return {
    label,
    played,
    wins,
    currentStreak: Math.max(0, ...lines.map((l) => l.currentStreak)),
    bestStreak: Math.max(0, ...lines.map((l) => l.bestStreak)),
    average: count ? weighted / count : null,
  };
}

/** The daily player games, each with a line per league the API lists, in the site's order. Letter Jacket has its own summary. */
export function playerGames(stats: GameStats[]): GameSummary[] {
  return GAMES.flatMap(({ slug, name }) => {
    if (slug === 'letter-jacket') return [];
    const rows = stats.filter((s) => s.game === slug);
    if (!rows.length) return [];
    const misses = MISS_GAMES.has(slug);
    const points = POINT_GAMES.has(slug);
    const lines = rows.map((s) => ({
      label: LEAGUE_NAMES[(s.league ?? 'nba') as League],
      played: s.played,
      wins: s.wins,
      currentStreak: s.currentStreak,
      bestStreak: s.bestStreak,
      // A points game averages every day played, losses too; the others average their solves.
      average: points ? (s.played ? (s.totalPoints ?? 0) / s.played : null) : averageSolve(s.distribution, misses),
    }));
    return [{ slug, name, total: totalOf(name, lines, points), lines, averageOf: misses ? 'misses' as const : points ? 'points' as const : 'guesses' as const }];
  });
}

/** Letter Jacket: the daily word's record from the API, then practice, which this browser keeps per word length. */
export function letterJacket(byLength: Record<WordLength, LengthStats>, daily?: GameStats): GameSummary {
  const dailyLine: StatLine[] = daily
    ? [{
        label: 'Daily',
        played: daily.played,
        wins: daily.wins,
        currentStreak: daily.currentStreak,
        bestStreak: daily.bestStreak,
        average: averageSolve(daily.distribution),
      }]
    : [];
  const lines = WORD_LENGTHS.map((length) => {
    const s = byLength[length];
    return {
      label: `Practice, ${length}`,
      played: s.totalGames,
      wins: s.wins,
      currentStreak: s.currentStreak,
      bestStreak: s.longestStreak,
      average: averageSolve(s.distribution),
    };
  });
  const all = [...dailyLine, ...lines];
  return { slug: 'letter-jacket', name: 'Letter Jacket', total: totalOf('Letter Jacket', all), lines: all, averageOf: 'guesses' };
}

/** The whole record in a few numbers. */
export function overall(
  games: GameSummary[], numbers: NumbersStats | null, stats: GameStats[], byLength: Record<WordLength, LengthStats> | null,
): Overall {
  const totals = games.map((g) => g.total);
  const played = totals.reduce((s, t) => s + t.played, 0);
  const wins = totals.reduce((s, t) => s + t.wins, 0);
  // A points game's gold card is a perfect score, the last of its distribution; the others' is a first-guess solve.
  const firstTry = stats.reduce((s, row) => s + ((POINT_GAMES.has(row.game) ? row.distribution.at(-1) : row.distribution[0]) ?? 0), 0)
    + (byLength ? WORD_LENGTHS.reduce((s, l) => s + byLength[l].distribution[0], 0) : 0);
  const quizzes = numbers?.played ?? 0;
  const favorite = [...games.map((g) => ({ name: g.name, played: g.total.played })), { name: "Numbers Don't Lie", played: quizzes }]
    .reduce<{ name: string; played: number } | null>((best, g) => (g.played > (best?.played ?? 0) ? g : best), null);
  return {
    played: played + quizzes,
    wins,
    winRate: winRate({ played, wins }),
    currentStreak: Math.max(0, numbers?.currentStreak ?? 0, ...totals.map((t) => t.currentStreak)),
    bestStreak: Math.max(0, numbers?.bestStreak ?? 0, ...totals.map((t) => t.bestStreak)),
    gold: firstTry + (numbers?.perfect ?? 0),
    favorite: favorite?.name ?? null,
  };
}

/** The latest dailies and quizzes together, newest first. */
export function recentResults(history: HistoryEntry[], numbers: NumbersStats | null, limit = 10): RecentResult[] {
  const games: RecentResult[] = history.map((h) => ({
    date: h.date,
    game: h.name,
    // Letter Jacket's word is the same in every sport, so it shows no league.
    league: h.game === 'letter-jacket' ? '' : LEAGUE_NAMES[h.league ?? 'nba'],
    number: h.number,
    outcome: outcomeOf(h),
    won: h.status === 'won',
    link: `/${h.game}/puzzle/${h.puzzleId}`,
  }));
  const quizzes: RecentResult[] = (numbers?.recent ?? []).map((r) => ({
    date: r.date, game: "Numbers Don't Lie", league: '', number: null, outcome: `${r.correct} of 5`, won: null, link: null,
  }));
  // A stable sort keeps the API's order within a day.
  return [...games, ...quizzes].sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit);
}

function outcomeOf(h: HistoryEntry): string {
  if (POINT_GAMES.has(h.game)) return `${h.guesses} of ${h.maxGuesses} points`;
  if (MISS_GAMES.has(h.game)) {
    if (h.status === 'lost') return 'Missed';
    const sweep = MISS_GAME_SWEEPS[h.game] ?? 'Full photo';
    return h.guesses === 0 ? `${sweep}, no misses` : `${sweep}, ${h.guesses} ${h.guesses === 1 ? 'miss' : 'misses'}`;
  }
  if (h.status === 'lost') return 'Missed';
  return h.guesses === 1 ? 'Solved in 1 guess' : `Solved in ${h.guesses}`;
}

/** "2026-11-29" as "Nov 29", read as a calendar day so no time zone moves it. */
export function shortDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}
