import { APIRequestContext, Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mapPoint } from '../src/app/games/born-and-raised/projection';
import { MAP_WIDTH } from '../src/app/games/born-and-raised/us-map';
import { expect, test } from './support';

interface Venue {
  name: string;
  latitude: number;
  longitude: number;
}
interface HomeFieldState {
  puzzleId: number;
  status: string;
  guesses: { feedback: { answer: Venue } }[];
}

let venues: Venue[];

/**
 * Learns where today's five venues are by dropping one pin a round through the API as a throwaway player: every pin
 * is told where its venue is. The venues come from the shipped list, not the test fixtures.
 */
async function learnVenues(request: APIRequestContext) {
  const headers = { 'X-Anon-Id': `e2e-${randomUUID()}` };
  let state: HomeFieldState = await (await request.get('/api/home-field/daily', { headers })).json();
  for (let round = 0; round < 5; round++) {
    const response = await request.post(`/api/home-field/${state.puzzleId}/guess`, { headers, data: { place: '39.00,-98.00' } });
    expect(response.ok()).toBe(true);
    state = await response.json();
  }
  expect(state.status).not.toBe('playing');
  return state.guesses.map((g) => g.feedback.answer);
}

/** Taps the map where a point is and drops the pin there. */
async function pinAt(page: Page, latitude: number, longitude: number) {
  const map = page.locator('.map svg');
  const box = (await map.boundingBox())!;
  const at = mapPoint(latitude, longitude);
  const scale = box.width / MAP_WIDTH;
  await map.click({ position: { x: at.x * scale, y: at.y * scale } });
  await page.getByRole('button', { name: 'Drop pin' }).click();
}

/** A point across the country from a venue, too far for any points. */
const farFrom = (v: Venue): [number, number] => (v.longitude < -100 ? [44.5, -69.5] : [39.5, -117]);

test.beforeAll(async ({ request }) => {
  venues = await learnVenues(request);
  expect(new Set(venues.map((v) => v.name)).size).toBe(5);
});

test.beforeEach(async ({ page }) => {
  await page.goto('/home-field');
  await expect(page.locator('.meta')).toContainText('No. 1 ·');
  await expect(page.locator('.map path')).toHaveCount(51);
});

test('pinning all five right on wins with a perfect score', async ({ page }) => {
  await expect(page.locator('.venue .kb-label')).toContainText('Venue 1 of 5');
  await expect(page.locator('.venue strong')).toHaveText(venues[0].name);
  await expect(page.getByRole('combobox', { name: 'Guess a player' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Drop pin' })).toBeDisabled();

  await pinAt(page, venues[0].latitude, venues[0].longitude);
  await expect(page.locator('.note')).toContainText(`${venues[0].name} is in`);
  await expect(page.locator('.note')).toContainText('+3');
  await expect(page.locator('.venue .kb-label')).toContainText('Venue 2 of 5');

  for (const v of venues.slice(1)) await pinAt(page, v.latitude, v.longitude);

  const result = page.locator('.result');
  await expect(result).toContainText('15 of 15 points');
  await expect(result.locator('strong')).toHaveText('5 of 5 on the map');
  await expect(page.locator('.map .tag')).toHaveCount(5);
});

test('pins far from every venue lose the day with nothing on the card', async ({ page }) => {
  for (const v of venues) {
    await pinAt(page, ...farFrom(v));
    await expect(page.locator('.note')).toContainText('no points');
  }
  await expect(page.locator('.result')).toContainText('0 of 15 points');
  await expect(page.getByRole('list', { name: 'Scorecard' }).locator('.pts.zero')).toHaveCount(5);
});

test('the home page lists Home Field with an edition for each league', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'Home Field' }) });
  await expect(card).toContainText('Drop a pin where each one stands');
  await expect(card.getByRole('link')).toHaveCount(4);
  expect(await card.getByRole('link').evaluateAll((links) => links.map((a) => a.getAttribute('href'))))
    .toEqual(['/home-field', '/home-field/nfl', '/home-field/mlb', '/home-field/nhl']);
});
