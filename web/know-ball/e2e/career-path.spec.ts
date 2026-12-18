import { Player, expect, guessPlayer, learnDaily, players, test } from './support';

let answer: Player;
let wrong: Player[];

test.beforeAll(async ({ request }) => {
  ({ answer, wrong } = await learnDaily(request, 'career-path', await players(request, true)));
});

test.beforeEach(async ({ page }) => {
  await page.goto('/career-path');
  await expect(page.getByRole('heading', { name: 'Whose career is this?' })).toBeVisible();
  await expect(page.locator('.meta')).toContainText('No. 1 ·');
});

test('the path is shown, a miss opens a hint, and the answer wins', async ({ page }) => {
  // At least three franchises, each with its years.
  const stops = page.locator('ol.rail > li');
  expect(await stops.count()).toBeGreaterThanOrEqual(3);
  await expect(stops.first().locator('small')).toContainText(/season/);
  const hints = page.getByRole('list', { name: 'Hints' }).getByRole('listitem');
  await expect(hints.first()).not.toHaveClass(/open/);

  await guessPlayer(page, wrong[0].fullName);
  await expect(hints.first()).toHaveClass(/open/);
  const misses = page.getByRole('list', { name: 'Wrong guesses, newest first' });
  await expect(misses.getByText(wrong[0].fullName, { exact: true })).toBeVisible();
  await expect(misses.locator('small')).toHaveText(/^(None of these stops|Also played for .+)$/);

  await page.getByRole('combobox', { name: 'Guess a player' }).fill(wrong[0].fullName);
  const duplicate = page.waitForResponse((r) => r.request().method() === 'POST' && /\/guess$/.test(r.url()));
  await page.getByRole('option').filter({ hasText: wrong[0].fullName }).first().click();
  expect((await duplicate).status()).toBe(400);
  await expect(page.locator('.kb-toast')).toContainText('You already guessed');
  await expect(page.getByRole('img', { name: '1 of 6 guesses used' })).toBeVisible();

  await guessPlayer(page, answer.fullName);
  const result = page.locator('.result');
  await expect(result).toContainText('Solved in 2 guesses');
  await expect(result.getByText(answer.fullName, { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Guess a player' })).toHaveCount(0);
});

test('six misses lose and show the answer, then a practice round starts', async ({ page }) => {
  for (const player of wrong.slice(0, 6)) await guessPlayer(page, player.fullName);

  const result = page.locator('.result');
  await expect(result).toContainText('The answer was');
  await expect(result.getByText(answer.fullName, { exact: true })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Wrong guesses, newest first' }).getByRole('listitem')).toHaveCount(6);

  await result.getByRole('button', { name: 'Practice round' }).click();
  await expect(page).toHaveURL(/\/career-path\/puzzle\/\d+$/);
  await expect(page.locator('.meta')).toContainText('Practice round');
  await expect(page.getByRole('combobox', { name: 'Guess a player' })).toBeEnabled();
});

test('a skip opens a clue for a guess, and giving up loses and shows the answer', async ({ page }) => {
  const hints = page.getByRole('list', { name: 'Hints' }).getByRole('listitem');
  await page.getByRole('button', { name: 'Skip for a clue' }).click();
  await expect(hints.first()).toHaveClass(/open/);
  await expect(page.getByRole('img', { name: '1 of 6 guesses used' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Wrong guesses, newest first' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Show answer', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show the answer?' });
  await expect(dialog).toContainText('ends your streak');
  await dialog.getByRole('button', { name: 'Show the answer' }).click();

  const result = page.locator('.result');
  await expect(result).toContainText('Gave up · the answer was');
  await expect(result.getByText(answer.fullName, { exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Guess a player' })).toHaveCount(0);

  // A reload finds the round over, and the stats count it as played, not won.
  await page.reload();
  await expect(page.locator('.result')).toContainText('Gave up');
  await page.getByRole('button', { name: 'Statistics' }).click();
  const stats = page.getByRole('dialog', { name: 'Statistics' });
  await expect(stats.locator('.stats div').nth(0).locator('dd')).toHaveText('1');
  await expect(stats.locator('.stats div').nth(1).locator('dd')).toHaveText('0%');
});
