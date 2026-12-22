import { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, repoRoot, test } from './support';

type Status = 'correct' | 'present' | 'absent';

/** The answer list the server draws from, by category. */
const bank: Record<string, string> = JSON.parse(
  readFileSync(resolve(repoRoot, 'src/KnowBall.Application/Games/LetterJacket/Data/sports-words.json'), 'utf8'),
);

test.describe('practice', () => {
test.beforeEach(async ({ page }) => {
  await page.goto('/letter-jacket/practice');
  await expect(page.getByRole('status').filter({ hasText: 'Guess 1 of 6' })).toBeVisible();
});

/**
 * The server picks the word at random, so this plays it the way a person would: take both hints
 * (they cost nothing), then guess only words that fit every score so far. With the category and
 * one placed letter, every word in the bank is found within four guesses.
 */
test('the hints and the scores lead to the word, and a win is recorded', async ({ page }) => {
  const category = await revealHint(page, 'Category', 'Reveal category');
  const letter = (await revealHint(page, 'Letter', 'Reveal letter')).match(/^Letter (\d) is ([A-Z])$/)!;
  const [position, placed] = [Number(letter[1]) - 1, letter[2].toLowerCase()];

  let candidates = bank[category].split(' ').filter((w) => w.length === 5 && w[position] === placed);
  expect(candidates.length).toBeGreaterThan(0);

  for (let guesses = 1; ; guesses++) {
    const guess = candidates[0];
    const score = await submit(page, guess);
    await expect(page.getByRole('group', { name: new RegExp(`^Guess ${guesses}: ${guess[0]} ${score[0]}`) })).toBeVisible();
    if (score.every((s) => s === 'correct')) {
      await expect(page.locator('.outcome')).toContainText(`Solved in ${guesses} ${guesses === 1 ? 'guess' : 'guesses'}`);
      break;
    }
    candidates = candidates.filter((w) => scoreOf(w, guess).join() === score.join());
    expect(guesses).toBeLessThan(6);
  }
  await expect(page.getByRole('status').filter({ hasText: 'Solved' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: 'Solved' })).toBeVisible();

  await page.getByRole('button', { name: 'Stats' }).click();
  const stats = page.getByRole('dialog', { name: /Statistics/ });
  await expect(stats.locator('.stats div', { hasText: 'Played' }).locator('dd')).toHaveText('1');
  await expect(stats.locator('.stats div', { hasText: 'Win %' }).locator('dd')).toHaveText('100%');
});

test('a made-up word costs nothing, six misses lose, and play again starts fresh', async ({ page }) => {
  await page.keyboard.type('zzzzz');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Not in the word list. Try again.')).toBeVisible();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Backspace');
  await expect(page.getByRole('status').filter({ hasText: 'Guess 1 of 6' })).toBeVisible();

  // Everyday words from the dictionary; none of them is a sports answer.
  for (const word of ['about', 'other', 'which', 'their', 'there', 'would']) await submit(page, word);

  const outcome = page.locator('.outcome');
  await expect(outcome).toContainText('The word was');
  const answer = (await outcome.locator('strong').textContent())!.trim().toLowerCase();
  expect(Object.values(bank).join(' ').split(' ')).toContain(answer);
  await expect(page.getByRole('group', { name: /^Guess 6: w / })).toBeVisible();

  await outcome.getByRole('button', { name: 'Play again' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Guess 1 of 6' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Guess 1: empty' })).toBeVisible();

  await page.getByRole('button', { name: 'Stats' }).click();
  const stats = page.getByRole('dialog', { name: /Statistics/ });
  await expect(stats.locator('.stats div', { hasText: 'Played' }).locator('dd')).toHaveText('1');
  await expect(stats.locator('.stats div', { hasText: 'Win %' }).locator('dd')).toHaveText('0%');
});

test('a guess saved before its response was lost shows at once, and the next word is a new guess', async ({ page }) => {
  await page.route('**/api/letter-jacket/games/*/guesses', async (route) => {
    const committed = await route.fetch();
    expect(committed.ok()).toBe(true);
    expect((await committed.json()).attemptsRemaining).toBe(5);
    // Commit the guess, then drop its response before the browser receives it.
    await route.abort('failed');
  }, { times: 1 });
  await page.keyboard.type('about');
  await page.keyboard.press('Enter');
  // The page reloads the round from the server, so the saved guess appears without a retry.
  await expect(page.getByRole('status').filter({ hasText: 'Guess 2 of 6' })).toBeVisible();
  await expect(page.getByRole('group', { name: /^Guess 1: a / })).toBeVisible();
  await expect(page.getByText('Error checking the word. Please try again.')).toHaveCount(0);
  await page.keyboard.type('other');
  const response = page.waitForResponse((r) => /\/guesses$/.test(r.url()));
  await page.keyboard.press('Enter');
  expect((await (await response).json()).attemptsRemaining).toBe(4);
  await expect(page.getByRole('status').filter({ hasText: 'Guess 3 of 6' })).toBeVisible();
});

test('retrying a guess that never reached the server reuses its request ID and scores it once', async ({ page }) => {
  let requestId = '';
  await page.route('**/api/letter-jacket/games/*/guesses', async (route) => {
    requestId = route.request().postDataJSON().requestId;
    await route.abort('failed');
  }, { times: 1 });
  await page.keyboard.type('about');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Error checking the word. Please try again.')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Guess 1 of 6' })).toBeVisible();
  const retryResponse = page.waitForResponse((r) => /\/guesses$/.test(r.url()));
  await page.keyboard.press('Enter');
  const retry = await retryResponse;
  expect(retry.request().postDataJSON().requestId).toBe(requestId);
  expect((await retry.json()).attemptsRemaining).toBe(5);
  await expect(page.getByRole('status').filter({ hasText: 'Guess 2 of 6' })).toBeVisible();
});

test('reload restores a committed guess after its response was lost, plus hints and typed input', async ({ page }) => {
  const category = await revealHint(page, 'Category', 'Reveal category');
  const letter = await revealHint(page, 'Letter', 'Reveal letter');
  await page.route('**/api/letter-jacket/games/*/guesses', async route => {
    const committed = await route.fetch();
    expect(committed.ok()).toBe(true);
    await route.abort('failed');
  }, { times: 1 });
  await page.keyboard.type('about');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Guess 2 of 6' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: 'Guess 2 of 6' })).toBeVisible();
  await expect(page.getByRole('group', { name: /^Guess 1: a / })).toBeVisible();
  await expect(page.locator('.hints')).toContainText(category);
  await expect(page.locator('.hints')).toContainText(letter);
  await page.keyboard.type('ot');
  await page.reload();
  await expect(page.getByRole('group', { name: 'Guess 2: ot', exact: true })).toBeVisible();
  await page.keyboard.type('her');
  const response = page.waitForResponse(r => /\/guesses$/.test(r.url()));
  await page.keyboard.press('Enter');
  expect((await (await response).json()).attemptsRemaining).toBe(4);
  await expect(page.getByRole('status').filter({ hasText: 'Guess 3 of 6' })).toBeVisible();
});

test('the word length can be changed and is remembered', async ({ page }) => {
  await page.getByRole('button', { name: '4 letters' }).click();
  await expect(page.getByRole('button', { name: '4 letters' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'm', exact: true }).click();
  for (const key of ['i', 't', 't']) await page.getByRole('button', { name: key, exact: true }).click();
  await expect(page.getByRole('group', { name: 'Guess 1: mitt' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: '4 letters' })).toHaveAttribute('aria-pressed', 'true');
});

// Phone screens with the browser's bars showing, down to the smallest in common use.
for (const [width, height] of [[375, 553], [320, 568], [390, 664], [412, 780]]) {
  test(`the whole board and keyboard fit a ${width} by ${height} screen`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const letters of [4, 5, 6]) {
      await page.getByRole('button', { name: `${letters} letters` }).click();
      await expect(page.getByRole('group', { name: /^Guess \d/ }).first().locator('.tile')).toHaveCount(letters);
      const keyboard = (await page.getByRole('group', { name: 'Keyboard' }).boundingBox())!;
      expect(keyboard.y + keyboard.height).toBeLessThanOrEqual(height);
      const title = (await page.getByRole('heading', { name: 'Letter Jacket' }).boundingBox())!;
      expect(title.y).toBeGreaterThanOrEqual(0);
      expect(await page.evaluate(() => scrollY)).toBe(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  });
}

test('a game that cannot start says so and starts from the retry button', async ({ page }) => {
  await page.evaluate(() => localStorage.clear());
  await page.route('**/api/letter-jacket/games', (route) => route.fulfill({ status: 503, json: {} }));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('could not be started');
  await page.unroute('**/api/letter-jacket/games');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Guess 1 of 6' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

});

test.describe('daily', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/letter-jacket');
    await expect(page.getByRole('status').filter({ hasText: 'Guess 1 of 6' })).toBeVisible();
  });

  test("today's word is won with the hints, keeps its streak and shows in the archive", async ({ page }) => {
    const label = page.locator('.daily-label');
    await expect(label).toContainText('No. 1');
    const length = await page.getByRole('group', { name: 'Guess 1: empty' }).locator('.tile').count();
    expect(length).toBeGreaterThanOrEqual(4);
    await expect(page.getByRole('button', { name: '4 letters' })).toHaveCount(0);

    const category = await revealHint(page, 'Category', 'Reveal category');
    const letter = (await revealHint(page, 'Letter', 'Reveal letter')).match(/^Letter (\d) is ([A-Z])$/)!;
    const [position, placed] = [Number(letter[1]) - 1, letter[2].toLowerCase()];
    let candidates = bank[category].split(' ').filter((w) => w.length === length && w[position] === placed);
    expect(candidates.length).toBeGreaterThan(0);

    let guesses = 1;
    for (; ; guesses++) {
      const guess = candidates[0];
      const score = await submitDaily(page, guess);
      if (score.every((s) => s === 'correct')) break;
      candidates = candidates.filter((w) => scoreOf(w, guess).join() === score.join());
      expect(guesses).toBeLessThan(6);
    }
    const outcome = page.locator('.outcome');
    await expect(outcome).toContainText(`Solved in ${guesses}`);
    await expect(outcome).toContainText(category);
    await expect(outcome).toContainText('Next word in');

    // The round is the server's: a reload shows it finished, hints and all.
    await page.reload();
    await expect(page.getByRole('status').filter({ hasText: 'Solved' })).toBeVisible();

    await page.getByRole('button', { name: 'Stats' }).click();
    const stats = page.getByRole('dialog', { name: /Statistics/ });
    await expect(stats.locator('.stats div', { hasText: 'Streak' }).locator('dd')).toHaveText('1');
    await expect(stats.locator('.stats div', { hasText: 'Played' }).locator('dd')).toHaveText('1');
    await page.keyboard.press('Escape');

    await page.getByRole('button', { name: 'Past puzzles' }).click();
    const archive = page.getByRole('dialog', { name: 'Past puzzles' });
    await expect(archive.locator('.archive li').first()).toContainText('No. 1');
    await expect(archive.locator('.archive li').first()).toContainText(`Solved in ${guesses}`);
    await archive.getByRole('link', { name: 'Practice round' }).click();
    await expect(page).toHaveURL(/\/letter-jacket\/practice$/);
    await expect(page.getByRole('button', { name: '4 letters' })).toBeVisible();
  });

  test('a made-up word is turned away, and showing the word ends the day as a loss', async ({ page }) => {
    const length = await page.getByRole('group', { name: 'Guess 1: empty' }).locator('.tile').count();
    await page.keyboard.type('z'.repeat(length));
    await page.keyboard.press('Enter');
    await expect(page.getByText('Not in the word list. Try again.')).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Guess 1 of 6' })).toBeVisible();

    await page.getByRole('button', { name: 'Show word' }).click();
    const confirm = page.getByRole('dialog', { name: 'Show the word?' });
    await expect(confirm).toContainText('ends your streak');
    await confirm.getByRole('button', { name: 'Show the word' }).click();
    const outcome = page.locator('.outcome');
    await expect(outcome).toContainText('The word was');
    const answer = (await outcome.locator('strong').textContent())!.trim().toLowerCase();
    expect(answer).toHaveLength(length);
    expect(Object.values(bank).join(' ').split(' ')).toContain(answer);
  });

  test("the daily's board and keyboard fit a 320 by 568 screen", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const keyboard = (await page.getByRole('group', { name: 'Keyboard' }).boundingBox())!;
    expect(keyboard.y + keyboard.height).toBeLessThanOrEqual(568);
    expect(keyboard.x + keyboard.width).toBeLessThanOrEqual(320);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});

/** Types a word on the daily, submits it and returns its score from the saved round. */
async function submitDaily(page: Page, word: string): Promise<Status[]> {
  await page.keyboard.type(word);
  const response = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/letter-jacket\/\d+\/guess$/.test(r.url()));
  await page.keyboard.press('Enter');
  const body = await (await response).json();
  const last = body.guesses.filter((g: { feedback: { hint?: unknown } }) => !g.feedback.hint).at(-1);
  expect(last.feedback.word).toBe(word);
  return last.feedback.score;
}

/** Opens a hint, reveals it and returns its text as the hint button then shows it. */
async function revealHint(page: Page, button: string, reveal: string): Promise<string> {
  await page.getByRole('button', { name: button, exact: true }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByRole('button', { name: reveal }).click();
  await dialog.getByRole('button', { name: 'Got it' }).click();
  await expect(dialog).toHaveCount(0);
  return (await page.locator('.hints .btn.hint.revealed').last().textContent())!.trim();
}

/** Types a word, submits it and returns the server's score for it. */
async function submit(page: Page, word: string): Promise<Status[]> {
  await page.keyboard.type(word);
  const response = page.waitForResponse((r) => r.request().method() === 'POST' && /\/guesses$/.test(r.url()));
  await page.keyboard.press('Enter');
  const body = await (await response).json();
  expect(body.valid).toBe(true);
  return body.score;
}

/** The scoring the server uses: repeated letters are only marked present while unmatched. */
function scoreOf(answer: string, guess: string): Status[] {
  const score: Status[] = [...guess].map((c, i) => (c === answer[i] ? 'correct' : 'absent'));
  const unmatched = new Map<string, number>();
  [...answer].forEach((c, i) => score[i] !== 'correct' && unmatched.set(c, (unmatched.get(c) ?? 0) + 1));
  [...guess].forEach((c, i) => {
    if (score[i] === 'correct' || !unmatched.get(c)) return;
    score[i] = 'present';
    unmatched.set(c, unmatched.get(c)! - 1);
  });
  return score;
}

test('showing the word ends a practice game as a loss', async ({ page }) => {
  await page.goto('/letter-jacket/practice');
  await page.getByRole('button', { name: 'Show word', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show the word?' });
  await dialog.getByRole('button', { name: 'Show the word' }).click();
  await expect(page.locator('.outcome')).toContainText('The word was');
  await expect(page.locator('.outcome strong')).toHaveText(/^[a-z]{5}$/i);
});
