import { TodayEntry } from './game-api';
import { todayPlan } from './today-plan';

const entry = (overrides: Partial<TodayEntry>): TodayEntry => ({
  game: 'scouting-report', league: 'nba', name: 'Scouting Report', available: true, number: 12, status: 'new', guesses: 0, maxGuesses: 8, ...overrides,
});

describe('todayPlan', () => {
  it('lists each available edition and the quiz, in the site order', () => {
    const plan = todayPlan([
      entry({ league: 'nfl' }),
      entry({}),
      entry({ game: 'career-path', status: 'won', guesses: 2 }),
      entry({ game: 'team-photo', available: false }),
    ], null);
    expect(plan.items.map((i) => i.title)).toEqual(['Scouting Report NBA', 'Scouting Report NFL', 'Career Path', "Numbers Don't Lie"]);
    expect(plan.items.map((i) => i.link)).toEqual(['/scouting-report', '/scouting-report/nfl', '/career-path', '/numbers-dont-lie']);
    expect([plan.played, plan.total]).toEqual([1, 4]);
    expect(plan.next?.key).toBe('scouting-report');
  });

  it('suggests a puzzle already started before a new one', () => {
    const plan = todayPlan([entry({}), entry({ game: 'back-of-the-card', status: 'playing', guesses: 2 })], null);
    expect(plan.next?.key).toBe('back-of-the-card');
  });

  it('counts the quiz from this browser and has nothing next when all are done', () => {
    const plan = todayPlan([entry({ status: 'lost', guesses: 8 })], { date: '2026-12-01', answered: 5, correct: 4, complete: true, streak: 2 });
    expect([plan.played, plan.total, plan.next]).toEqual([2, 2, null]);
  });

  it('leaves out paused games', () => {
    const plan = todayPlan([entry({})], null, ['scouting-report', 'numbers-dont-lie']);
    expect(plan.items).toEqual([]);
  });
});
