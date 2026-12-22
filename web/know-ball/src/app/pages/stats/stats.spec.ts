import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GameStats, HistoryEntry, NumbersStats } from '../../core/game-api';
import { recordGame } from '../../games/letter-jacket/letter-jacket-stats';
import { useMemoryStorage } from '../../games/letter-jacket/memory-storage';
import { Stats } from './stats';
import { averageSolve, letterJacket, overall, playerGames, recentResults, shortDate, totalOf } from './stats-summary';

const row = (overrides: Partial<GameStats>): GameStats => ({
  game: 'scouting-report', league: 'nba', name: 'Scouting Report', maxGuesses: 8,
  played: 0, wins: 0, currentStreak: 0, bestStreak: 0, distribution: [0, 0, 0, 0, 0, 0, 0, 0], ...overrides,
});
const past = (overrides: Partial<HistoryEntry>): HistoryEntry => ({
  game: 'career-path', league: 'nba', name: 'Career Path', puzzleId: 4, number: 3, date: '2026-11-29',
  status: 'won', guesses: 2, maxGuesses: 6, ...overrides,
});
const quiz = (overrides: Partial<NumbersStats> = {}): NumbersStats => ({
  played: 0, perfect: 0, correct: 0, currentStreak: 0, bestStreak: 0, distribution: [0, 0, 0, 0, 0, 0], recent: [], ...overrides,
});

describe('stats summary', () => {
  it('averages guesses in a solve, or misses for a game that counts them', () => {
    expect(averageSolve([1, 1, 0, 0])).toBe(1.5);
    expect(averageSolve([1, 1, 0, 0], true)).toBe(0.5);
    expect(averageSolve([0, 0, 0])).toBeNull();
  });

  it('totals lines with summed counts, the longest streaks and an average weighted by solves', () => {
    const total = totalOf('All', [
      { label: 'NBA', played: 4, wins: 3, currentStreak: 2, bestStreak: 5, average: 2 },
      { label: 'NFL', played: 2, wins: 1, currentStreak: 3, bestStreak: 3, average: 6 },
      { label: 'MLB', played: 0, wins: 0, currentStreak: 0, bestStreak: 0, average: null },
    ]);
    expect(total).toEqual({ label: 'All', played: 6, wins: 4, currentStreak: 3, bestStreak: 5, average: 3 });
  });

  it('groups the API rows by game in the site order, with a line per league', () => {
    const games = playerGames([
      row({ game: 'team-photo', name: 'Team Photo', maxGuesses: 4, played: 2, wins: 2, distribution: [1, 1, 0, 0] }),
      row({ played: 3, wins: 2, distribution: [0, 2, 0, 0, 0, 0, 0, 0] }),
      row({ league: 'nfl', played: 1, wins: 1, distribution: [1, 0, 0, 0, 0, 0, 0, 0] }),
    ]);
    expect(games.map((g) => g.slug)).toEqual(['scouting-report', 'team-photo']);
    expect(games[0].lines.map((l) => [l.label, l.played, l.average])).toEqual([['NBA', 3, 2], ['NFL', 1, 1]]);
    expect(games[0].total.played).toBe(4);
    expect([games[1].averageOf, games[1].total.average]).toEqual(['misses', 0.5]);
  });

  it('averages Born and Raised points over every day played, losses too', () => {
    const born = (overrides: Partial<GameStats>) => row({ game: 'born-and-raised', name: 'Born and Raised', maxGuesses: 10, distribution: Array(10).fill(0), ...overrides });
    const [game] = playerGames([
      // A 9-point win and a 3-point loss: 6 a day, where the wins alone would say 9.
      born({ played: 2, wins: 1, distribution: [0, 0, 0, 0, 0, 0, 0, 0, 1, 0], totalPoints: 12 }),
      born({ league: 'nfl', played: 1, wins: 1, distribution: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1], totalPoints: 10 }),
      born({ league: 'mlb' }),
    ]);
    expect(game.averageOf).toBe('points');
    expect(game.lines.map((l) => l.average)).toEqual([6, 10, null]);
    expect(game.total.average).toBeCloseTo(22 / 3);
  });

  it('sums every game and the quiz into the overall line, with gold cards and the most played game', () => {
    const stats = [row({ played: 2, wins: 1, currentStreak: 1, bestStreak: 1, distribution: [1, 0, 0, 0, 0, 0, 0, 0] })];
    const lengths = { 4: emptyLength(), 5: { ...emptyLength(), totalGames: 1, wins: 1, currentStreak: 1, longestStreak: 4, distribution: [1, 0, 0, 0, 0, 0] }, 6: emptyLength() };
    const games = [letterJacket(lengths), ...playerGames(stats)];
    const whole = overall(games, quiz({ played: 3, perfect: 1, currentStreak: 3, bestStreak: 3 }), stats, lengths);
    expect(whole).toEqual({ played: 6, wins: 2, winRate: 67, currentStreak: 3, bestStreak: 4, gold: 3, favorite: "Numbers Don't Lie" });
    expect(overall([], null, [], null)).toEqual({ played: 0, wins: 0, winRate: null, currentStreak: 0, bestStreak: 0, gold: 0, favorite: null });
  });

  it('mixes recent dailies and quizzes newest first, in words', () => {
    const recent = recentResults([
      past({}),
      past({ game: 'team-photo', name: 'Team Photo', league: 'mlb', puzzleId: 9, date: '2026-11-28', guesses: 1, maxGuesses: 4 }),
      past({ game: 'scouting-report', name: 'Scouting Report', puzzleId: 2, date: '2026-11-27', status: 'lost', guesses: 8 }),
    ], quiz({ recent: [{ date: '2026-11-30', correct: 4 }] }));
    expect(recent.map((r) => [r.date, r.game, r.league, r.outcome, r.link])).toEqual([
      ['2026-11-30', "Numbers Don't Lie", '', '4 of 5', null],
      ['2026-11-29', 'Career Path', 'NBA', 'Solved in 2', '/career-path/puzzle/4'],
      ['2026-11-28', 'Team Photo', 'MLB', 'Full photo, 1 miss', '/team-photo/puzzle/9'],
      ['2026-11-27', 'Scouting Report', 'NBA', 'Missed', '/scouting-report/puzzle/2'],
    ]);
    expect(recentResults([past({}), past({})], null, 1)).toHaveLength(1);
  });

  it('writes a calendar day without letting the time zone move it', () => {
    expect(shortDate('2026-11-01')).toBe('Nov 1');
  });
});

describe('Stats page', () => {
  beforeEach(() => useMemoryStorage());

  async function render(daily: GameStats[] | 'down', history: HistoryEntry[] = [], numbers: NumbersStats = quiz()) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    const fixture = TestBed.createComponent(Stats);
    const http = TestBed.inject(HttpTestingController);
    const statsRequest = http.expectOne('/api/me/stats');
    if (daily === 'down') statsRequest.flush('boom', { status: 500, statusText: 'Server Error' });
    else statsRequest.flush(daily);
    http.expectOne('/api/me/history').flush(history);
    http.expectOne('/api/numbers-dont-lie/stats').flush(numbers);
    await fixture.whenStable();
    return { el: fixture.nativeElement as HTMLElement, http };
  }

  it('invites a new player to the games', async () => {
    const { el } = await render([row({}), row({ league: 'nfl' })]);
    expect(el.querySelector('.empty')?.textContent).toContain('No finished puzzles yet');
    expect(el.querySelector('a.kb-btn')?.getAttribute('href')).toBe('/');
    expect(el.querySelector('.games')).toBeNull();
  });

  it('shows the overall line, recent results and a card per game with its leagues', async () => {
    recordGame(5, { won: true, guesses: 3, timeMs: 90_000 });
    const { el } = await render(
      [row({ played: 2, wins: 1, currentStreak: 0, bestStreak: 1, distribution: [0, 1, 0, 0, 0, 0, 0, 0] }), row({ league: 'nfl' })],
      [past({ game: 'scouting-report', name: 'Scouting Report', status: 'lost', guesses: 8 })],
      quiz({ played: 1, correct: 5, perfect: 1, currentStreak: 1, bestStreak: 1, distribution: [0, 0, 0, 0, 0, 1] }),
    );

    expect([...el.querySelectorAll('.overall .line dd')].map((d) => d.textContent)).toEqual(['4', '67%', '1', '1']);
    expect(el.querySelector('.gold')?.textContent).toContain('1 gold card:');
    expect(el.querySelector('.recent li')?.textContent).toContain('Missed');
    expect([...el.querySelectorAll('.game h3')].map((h) => h.textContent)).toEqual(['Letter Jacket', 'Scouting Report', "Numbers Don't Lie"]);
    const scouting = [...el.querySelectorAll('.game')][1];
    expect([...scouting.querySelectorAll('tbody tr')].map((r) => [...r.children].map((c) => c.textContent?.trim()).join(' ')))
      .toEqual(['NBA 2 50% 0 2.0', 'NFL 0 – 0 –']);
    expect(el.querySelector('.game')?.textContent).toContain('Fastest practice solve 1:30');
    const quizCard = [...el.querySelectorAll('.game')][2];
    expect([...quizCard.querySelectorAll('.line dd')].map((d) => d.textContent)).toEqual(['1', '5.0', '1', '1']);
  });

  it('says when part of the record could not be loaded, and tries again', async () => {
    recordGame(5, { won: true, guesses: 2, timeMs: null });
    const { el, http } = await render('down');
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('could not be loaded');
    el.querySelector<HTMLButtonElement>('[role="alert"] button')!.click();
    http.expectOne('/api/me/stats').flush([]);
    http.expectOne('/api/me/history').flush([]);
    http.expectOne('/api/numbers-dont-lie/stats').flush(quiz());
  });
});

function emptyLength() {
  return { totalGames: 0, wins: 0, currentStreak: 0, longestStreak: 0, fastestSolveMs: null, fewestGuesses: null, distribution: [0, 0, 0, 0, 0, 0] };
}
