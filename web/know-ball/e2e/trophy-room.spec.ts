import { APIRequestContext } from '@playwright/test';
import { Player, asPlayer, expect, guessPlayer, players, test } from './support';

let winners: Player[];
let misses: Player[];

/** Learns today's winners, and four players who count as misses, by losing the daily through the API as a throwaway player. */
async function learnShelf(request: APIRequestContext, pool: Player[]) {
  const api = await asPlayer(request);
  let state = await api.daily('trophy-room');
  const wrong: Player[] = [];
  for (const player of pool) {
    state = await api.guess('trophy-room', state.puzzleId, player.id);
    const last = state.guesses[state.guesses.length - 1];
    if (!last.correct) wrong.push(player);
    if (state.status !== 'playing') break;
  }
  expect(state.status).toBe('lost');
  const all = (state.answer as unknown as { winners: { playerId: number; name: string }[] }).winners.map((w) => ({ id: w.playerId, fullName: w.name }));
  // One player can win two trophies, and is one name.
  const unique = [...new Map(all.map((w) => [w.id, w])).values()];
  return { unique, slots: all.length, wrong };
}

let slots: number;

test.beforeAll(async ({ request }) => {
  ({ unique: winners, slots, wrong: misses } = await learnShelf(request, await players(request, true)));
});

test.beforeEach(async ({ page }) => {
  await page.goto('/trophy-room');
  await expect(page.locator('.meta')).toContainText('No. 1 ·');
  await expect(page.locator('.banner b')).toHaveText(/^\d{4}–\d\d NBA awards$/);
});

test('each miss opens a hint on every trophy, and naming the winners fills the shelf', async ({ page }) => {
  await expect(page.locator('.trophy')).toHaveCount(slots);
  await expect(page.locator('.trophy.found')).toHaveCount(0);
  await expect(page.getByText(`0 of ${slots} on the shelf`)).toBeVisible();
  await expect(page.locator('.next-hint')).toHaveText("Next miss shows each winner's team.");

  await guessPlayer(page, misses[0].fullName);
  await expect(page.getByRole('img', { name: '1 of 4 misses used' })).toBeVisible();
  await expect(page.locator('.note')).toContainText(`${misses[0].fullName} won nothing on this shelf · miss · team hint open`);
  await expect(page.locator('.hints').first()).toBeVisible();
  await expect(page.locator('.next-hint')).toHaveText("Next miss shows each winner's position.");

  for (const winner of winners) await guessPlayer(page, winner.fullName);
  await expect(page.locator('.trophy.found')).toHaveCount(slots);
  const result = page.locator('.result');
  await expect(result).toContainText('Every name, 1 miss');
  await expect(result.locator('strong')).toHaveText(await page.locator('.banner b').innerText());
  await expect(page.getByRole('combobox', { name: 'Guess a player' })).toHaveCount(0);

  await page.goto('/');
  const home = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: 'Trophy Room' }) });
  await expect(home.getByRole('link', { name: /^Trophy Room/ })).toHaveAttribute('href', '/trophy-room');
});

test('four misses lose and put the missing winners on the shelf', async ({ page }) => {
  await guessPlayer(page, winners[0].fullName);
  for (const player of misses.slice(0, 3)) await guessPlayer(page, player.fullName);
  await expect(page.getByRole('img', { name: '3 of 4 misses used' })).toBeVisible();
  await expect(page.locator('.hints li.line').first()).toBeVisible();
  await guessPlayer(page, misses[3].fullName);

  await expect(page.locator('.result')).toContainText('Out of misses');
  await expect(page.locator('.trophy.missed')).not.toHaveCount(0);
  await expect(page.locator('.trophy.found, .trophy.missed')).toHaveCount(slots);
  await expect(page.getByRole('list', { name: 'Misses, newest first' }).getByRole('listitem')).toHaveCount(4);
});
