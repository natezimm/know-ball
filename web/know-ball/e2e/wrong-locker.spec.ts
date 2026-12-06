import { APIRequestContext } from '@playwright/test';
import { League, asPlayer, expect, test } from './support';

interface Rooms {
  /** Each room's four player ids, as they stand. */
  rooms: number[][];
  /** Each room's odd one out. */
  odd: number[];
}

/** Learns today's rooms and their odd ones out by losing the daily through the API as a throwaway player. */
async function learnRooms(request: APIRequestContext, league: League): Promise<Rooms> {
  const api = await asPlayer(request);
  let state = await api.daily('wrong-locker', league);
  const payload = (state as unknown as { payload: { rounds: { players: { id: number }[] }[] } }).payload;
  const rooms = payload.rounds.map((r) => r.players.map((p) => p.id));
  for (const id of rooms.flat()) {
    state = await api.guess('wrong-locker', state.puzzleId, id);
    if (state.status !== 'playing') break;
  }
  expect(state.status).toBe('lost');
  const odd = (state.answer as unknown as { rounds: { odd: { id: number } }[] }).rounds.map((r) => r.odd.id);
  expect(odd).toHaveLength(5);
  return { rooms, odd };
}

for (const league of ['nba', 'nfl'] as const) {
  test.describe(`${league.toUpperCase()} edition`, () => {
    let day: Rooms;
    const path = league === 'nba' ? '/wrong-locker' : `/wrong-locker/${league}`;
    const locker = (page: import('@playwright/test').Page, room: number, id: number) =>
      page.locator('.locker').nth(day.rooms[room].indexOf(id));

    test.beforeAll(async ({ request }) => {
      day = await learnRooms(request, league);
    });

    test.beforeEach(async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('.meta')).toContainText('No. 1 ·');
      await expect(page.locator('.sign')).toContainText('Room 1 of 5');
    });

    test('finding the odd one in every room wins, and a wrong tap gives a hint', async ({ page }) => {
      await expect(page.locator('.locker')).toHaveCount(4);
      await expect(page.getByRole('combobox')).toHaveCount(0);

      const wrong = day.rooms[0].find((id) => id !== day.odd[0])!;
      await locker(page, 0, wrong).click();
      await expect(page.getByRole('img', { name: '1 of 3 misses used' })).toBeVisible();
      await expect(page.locator('.note')).toContainText('Not him.');
      await expect(locker(page, 0, wrong)).toBeDisabled();

      for (let i = 0; i < 5; i++) {
        if (i < 4) await expect(page.locator('.sign')).toContainText(`Room ${i + 1} of 5`);
        await locker(page, i, day.odd[i]).click();
        if (i < 4) await expect(page.locator('.cleared li')).toHaveCount(i + 1);
      }
      const result = page.locator('.result');
      await expect(result).toContainText('Every name, 1 miss');
      await expect(result).toContainText('5 of 5 rooms cleared');
      await expect(page.locator('.cleared li')).toHaveCount(5);
      await expect(page.locator('.cleared li').first()).toContainText('All three');
    });

    test('three wrong taps lose and show every room', async ({ page }) => {
      for (const id of day.rooms[0].filter((id) => id !== day.odd[0])) await locker(page, 0, id).click();

      await expect(page.locator('.result')).toContainText('Out of misses');
      await expect(page.locator('.room')).toHaveCount(0);
      await expect(page.locator('.cleared li')).toHaveCount(5);
      await expect(page.locator('.cleared li.missed')).toHaveCount(5);
    });
  });
}
