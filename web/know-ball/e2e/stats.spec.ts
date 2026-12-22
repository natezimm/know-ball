import { randomUUID } from 'node:crypto';
import { Player, asPlayer, expect, learnDaily, players, test } from './support';

let career: { answer: Player; wrong: Player[] };
let scouting: { answer: Player; wrong: Player[]; maxGuesses: number };

test.beforeAll(async ({ request }) => {
  const pool = await players(request, true);
  career = await learnDaily(request, 'career-path', pool);
  scouting = await learnDaily(request, 'scouting-report', await players(request, false));
});

/** Letter Jacket keeps its record in the browser: one five-letter win in three guesses. */
const letterJacketWin = {
  version: 1,
  byLength: {
    '5': { totalGames: 1, wins: 1, currentStreak: 1, longestStreak: 1, fastestSolveMs: 83_000, fewestGuesses: 3, distribution: [0, 0, 1, 0, 0, 0] },
  },
};

test('a new visitor finds the stats page empty, with a way to the games', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Stats' }).click();
  await expect(page).toHaveURL(/\/stats$/);
  await expect(page.getByRole('heading', { name: 'Overall' })).toBeVisible();
  await expect(page.getByText('No finished puzzles yet.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'By game' })).toHaveCount(0);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await page.getByRole('link', { name: 'Pick a game' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('totals, recent results and each game add up what this browser played', async ({ page, request }) => {
  // The browser plays under a known id, so the API can finish puzzles for it.
  const anon = `e2e-${randomUUID()}`;
  await page.addInitScript(([id, lj]) => {
    localStorage.setItem('knowball.anonId', id);
    localStorage.setItem('knowball.letter-jacket.stats', lj);
  }, [anon, JSON.stringify(letterJacketWin)]);
  const api = await asPlayer(request, anon);
  // Career Path solved on the second guess; Scouting Report lost.
  const path = await api.daily('career-path');
  await api.guess('career-path', path.puzzleId, career.wrong[0].id);
  await api.guess('career-path', path.puzzleId, career.answer.id);
  const report = await api.daily('scouting-report');
  for (const miss of scouting.wrong.slice(0, scouting.maxGuesses)) await api.guess('scouting-report', report.puzzleId, miss.id);

  // From a game's statistics dialog to the whole record.
  await page.goto('/career-path');
  await page.getByRole('button', { name: 'Statistics' }).click();
  await page.getByRole('link', { name: 'All your stats' }).click();
  await expect(page).toHaveURL(/\/stats$/);

  const overall = page.getByRole('region', { name: 'Overall' });
  await expect(overall.locator('.line dd')).toHaveText(['3', '67%', '1', '1']);
  await expect(overall).toContainText('Most played: Letter Jacket');
  await expect(overall).toContainText('0 gold cards');
  const recent = overall.getByRole('listitem');
  await expect(recent).toHaveCount(2);
  await expect(recent.filter({ hasText: 'Career Path' })).toContainText('Solved in 2');
  await expect(recent.filter({ hasText: 'Scouting Report' })).toContainText('Missed');

  const careerCard = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Career Path' }) });
  await expect(careerCard.locator('.line dd')).toHaveText(['1', '100%', '1', '1']);
  const nba = careerCard.getByRole('row', { name: /^NBA/ });
  await expect(nba.getByRole('cell')).toHaveText(['1', '100%', '1', '2.0']);
  await expect(careerCard.getByRole('row', { name: /^NFL/ }).getByRole('cell')).toHaveText(['0', '–', '0', '–']);

  const jacket = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Letter Jacket' }) });
  await expect(jacket.getByRole('row', { name: /^Practice, 5/ }).getByRole('cell')).toHaveText(['1', '100%', '1', '3.0']);
  await expect(jacket).toContainText('Fastest practice solve 1:23');

  const quiz = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: "Numbers Don't Lie" }) });
  await expect(quiz.locator('.line dd').first()).toHaveText('0');

  // A recent result opens that puzzle.
  await recent.filter({ hasText: 'Career Path' }).getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/career-path/puzzle/${path.puzzleId}$`));
});

test('the stats page fits a 320px phone without sideways scrolling', async ({ page, request }) => {
  const anon = `e2e-${randomUUID()}`;
  await page.addInitScript((id) => localStorage.setItem('knowball.anonId', id), anon);
  const api = await asPlayer(request, anon);
  const path = await api.daily('career-path');
  await api.guess('career-path', path.puzzleId, career.answer.id);

  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/stats');
  await expect(page.getByRole('heading', { name: 'By game' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
