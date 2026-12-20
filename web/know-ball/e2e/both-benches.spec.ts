import { APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { expect, guessPlayer, test } from './support';

interface Square {
  square: number;
  count: number;
  best: { playerId: number; name: string }[];
}

/**
 * Learns today's grid through the API: a throwaway player stops at once, which shows the best-known players who fit
 * each square. The game itself decides what fits, so the test never depends on which grid the seed data made.
 */
async function learnGrid(request: APIRequestContext): Promise<Square[]> {
  const headers = { 'X-Anon-Id': `e2e-${randomUUID()}` };
  const daily = await (await request.get('/api/both-benches/daily', { headers })).json();
  const stopped = await (await request.post(`/api/both-benches/${daily.puzzleId}/give-up`, { headers })).json();
  return stopped.answer.squares as Square[];
}

/** A name for each square, never one name twice, as far as the best-known lists allow. */
function plan(squares: Square[]): (string | null)[] {
  const used = new Set<number>();
  return squares.map((s) => {
    const pick = s.best.find((p) => !used.has(p.playerId));
    if (!pick) return null;
    used.add(pick.playerId);
    return pick.name;
  });
}

const LABEL = 'Name a player for this square';
let squares: Square[];

test.beforeAll(async ({ request }) => {
  squares = await learnGrid(request);
});

test.beforeEach(async ({ page }) => {
  await page.goto('/both-benches');
  await expect(page.locator('.meta')).toContainText('No. 1 ·');
  await expect(page.locator('.cell')).toHaveCount(9);
});

test('filling the grid with players who fit wins on points', async ({ page }) => {
  const names = plan(squares);
  const filled = names.filter(Boolean).length;
  // The seed data's grid has a best-known name for every square, enough to win.
  expect(filled).toBeGreaterThanOrEqual(6);

  for (const [i, name] of names.entries()) {
    if (!name) continue;
    await page.locator('.cell').nth(i).click();
    await guessPlayer(page, name, LABEL);
    await expect(page.locator('.cell').nth(i)).toHaveClass(/filled/);
    if (await page.locator('.result').count()) break;
  }
  // A grid that is not full yet is stopped, keeping what is filled.
  if (!(await page.locator('.result').count())) {
    await page.getByRole('button', { name: 'Stop here' }).click();
    await page.locator('.stop').getByRole('button', { name: 'Stop here' }).click();
  }

  const result = page.locator('.result');
  await expect(result).toContainText(`${filled} of 9 points`);
  await expect(result.locator('strong')).toHaveText(`${filled} of 9 filled`);
  await expect(page.locator('.deep')).toContainText('deep cuts');
  await expect(page.locator('.cell .pct').first()).toBeVisible();
  await expect(page.getByRole('combobox', { name: LABEL })).toHaveCount(0);
});

test('names that fit neither team are misses, and the third ends the grid as a loss', async ({ page }) => {
  // Players from another square: try each in square 0 until three miss.
  const others = squares.slice(1).flatMap((s) => s.best.map((p) => p.name));
  const fits = new Set(squares[0].best.map((p) => p.name));
  let misses = 0;
  for (const name of [...new Set(others)].filter((n) => !fits.has(n))) {
    await page.locator('.cell').nth(0).click();
    await guessPlayer(page, name, LABEL);
    await expect(page.locator('.cell').nth(0)).not.toHaveClass(/filled/);
    misses++;
    if (misses < 3) await expect(page.locator('.strikes i.used')).toHaveCount(misses);
    if (misses === 3) break;
  }
  expect(misses).toBe(3);

  await expect(page.locator('.result')).toContainText('0 of 9 points');
  await expect(page.locator('.answers li')).toHaveCount(9);
});
