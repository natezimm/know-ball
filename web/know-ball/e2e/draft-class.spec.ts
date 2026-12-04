import { APIRequestContext, Page } from '@playwright/test';
import { asPlayer, expect, test } from './support';

type Pick = { playerId: number; name: string; pick: number };

/** Today's five in pick order, learned by losing the daily through the API as a throwaway player. */
async function learnOrder(request: APIRequestContext, league: 'nba' | 'nfl'): Promise<Pick[]> {
  const api = await asPlayer(request);
  let state = await api.daily('draft-class', league);
  const ids = state.payload!.players!.map((p) => p.playerId);
  // Three different orders that each keep the first two the wrong way round of one another, so none can be right
  // unless the board itself was (it never is).
  for (const order of [ids, [ids[1], ids[0], ...ids.slice(2)], [ids[0], ids[1], ids[3], ids[2], ids[4]]]) {
    if (state.status !== 'playing') break;
    state = await api.order('draft-class', state.puzzleId, order);
  }
  expect(state.answer?.picks).toHaveLength(5);
  return state.answer!.picks!;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The names on the board, top to bottom. */
const board = (page: Page) => page.locator('.slot .name b').allInnerTexts();

/** Puts the board in this order of names by tapping each player and then the place he belongs in. */
async function arrange(page: Page, names: string[]) {
  for (const [i, name] of names.entries()) {
    const now = await board(page);
    if (now[i] === name) continue;
    await page.getByRole('button', { name: new RegExp(`^\\d\\w\\w: ${escape(name)}`) }).click();
    await page.getByRole('button', { name: new RegExp(`^\\d\\w\\w: ${escape(now[i])}`) }).click();
    await expect.poll(async () => (await board(page))[i]).toBe(name);
  }
}

let nba: Pick[];

test.beforeAll(async ({ request }) => {
  nba = await learnOrder(request, 'nba');
});

test.beforeEach(async ({ page }) => {
  await page.goto('/draft-class');
  await expect(page.locator('.meta')).toContainText('No. 1 ·');
  await expect(page.locator('.plaque b')).toHaveText(/^Class of \d{4}$/);
});

test('putting the five in pick order wins on the first try and shows each pick', async ({ page }) => {
  await expect(page.locator('.slot')).toHaveCount(5);
  await expect(page.getByRole('combobox', { name: 'Guess a player' })).toHaveCount(0);
  // Logos are cut off here, so each first team shows as its letters on the headshot's corner.
  await expect(page.locator('.slot .face .team.badge')).toHaveCount(5);
  expect(await board(page)).not.toEqual(nba.map((p) => p.name));

  await arrange(page, nba.map((p) => p.name));
  await page.getByRole('button', { name: /^Lock in order/ }).click();

  const result = page.locator('.result');
  await expect(result).toContainText('In order on the first try');
  await expect(result.locator('strong')).toHaveText(/^Class of \d{4}$/);
  await expect(page.locator('.reveal .pick b')).toHaveText(nba.map((p) => String(p.pick)));
  await expect(page.locator('.reveal li.right')).toHaveCount(5);
  await expect(page.getByRole('img', { name: '5 in place, 0 one off, 0 further off' })).toBeVisible();
});

test('a try marks each player, locks those in place, and the arrows step over them', async ({ page }) => {
  // Right but for the last two, the wrong way round: three in place, two one off.
  const names = nba.map((p) => p.name);
  await arrange(page, [...names.slice(0, 3), names[4], names[3]]);
  await page.getByRole('button', { name: /^Lock in order/ }).click();
  await expect(page.getByRole('img', { name: '1 of 3 tries used' })).toBeVisible();
  await expect(page.getByRole('img', { name: '3 in place, 2 one off, 0 further off' })).toBeVisible();
  await expect(page.locator('.slot.locked')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'You tried this order' })).toBeDisabled();
  await expect(page.getByRole('button', { name: `Move ${names[0]} later` })).toHaveCount(0);

  await page.getByRole('button', { name: `Move ${names[3]} earlier` }).click();
  await expect.poll(() => board(page)).toEqual(names);
  await page.getByRole('button', { name: /^Lock in order/ }).click();
  await expect(page.locator('.result')).toContainText('In order in 2 tries');
});

test('three wrong orders lose and reveal the real order', async ({ page }) => {
  // None of these puts anyone in his real place, so nothing locks between tries.
  const [a, b, c, d, e] = nba.map((p) => p.name);
  const tries = [[b, a, d, e, c], [b, c, a, e, d], [e, d, b, a, c]];
  for (const [i, order] of tries.entries()) {
    await arrange(page, order);
    await page.getByRole('button', { name: /^Lock in order/ }).click();
    if (i < 2) await expect(page.getByRole('img', { name: `${i + 1} of 3 tries used` })).toBeVisible();
  }
  await expect(page.locator('.result')).toContainText('Out of tries');
  for (const name of ['0 in place, 4 one off, 1 further off', '0 in place, 4 one off, 1 further off', '0 in place, 1 one off, 4 further off']) await expect(page.getByRole('img', { name }).first()).toBeVisible();
  await expect(page.locator('.reveal .name b')).toHaveText([a, b, c, d, e]);
  await expect(page.locator('.reveal li.right')).toHaveCount(0);
});

test('the NFL edition is its own daily, without kickers', async ({ page, request }) => {
  const nfl = await learnOrder(request, 'nfl');
  await page.goto('/draft-class/nfl');
  await expect(page.getByRole('link', { name: 'NFL' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.slot')).toHaveCount(5);
  // The kicker drafted in that class never makes the board.
  expect(await board(page)).not.toContain('Lefty Boot');

  await arrange(page, nfl.map((p) => p.name));
  await page.getByRole('button', { name: /^Lock in order/ }).click();
  await expect(page.locator('.result')).toContainText('In order on the first try');
  await expect(page.locator('.reveal .pick b')).toHaveText(nfl.map((p) => String(p.pick)));
});
