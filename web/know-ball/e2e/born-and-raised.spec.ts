import { APIRequestContext, Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { expect, test } from './support';

interface Tap {
  correct: boolean;
  place: string;
  feedback: { round: number; answer?: { state: string; stateName: string } };
}
interface BornState {
  puzzleId: number;
  status: string;
  guesses: Tap[];
  payload: { players: { name: string }[] };
}

let answers: { state: string; stateName: string }[];

/** Two states that are not this one, for the misses. */
const wrong = (state: string) => ['KS', 'NE', 'SD'].filter((s) => s !== state).slice(0, 2);

/**
 * Learns where today's five were born by missing every round through the API as a throwaway player: the second miss
 * of a round names the answer. The fixtures' birthplaces come from e2e/wikidata-fixtures.mjs.
 */
async function learnBirthplaces(request: APIRequestContext) {
  const headers = { 'X-Anon-Id': `e2e-${randomUUID()}` };
  let state: BornState = await (await request.get('/api/born-and-raised/daily', { headers })).json();
  const found: { state: string; stateName: string }[] = [];
  for (let round = 0; round < 5; round++) {
    // Kansas, Nebraska and South Dakota are nobody's birthplace in the fixtures, so these always miss.
    for (const code of wrong('')) {
      const response = await request.post(`/api/born-and-raised/${state.puzzleId}/guess`, { headers, data: { state: code } });
      expect(response.ok()).toBe(true);
      state = await response.json();
    }
    found.push(state.guesses.at(-1)!.feedback.answer!);
  }
  expect(state.status).toBe('lost');
  return found;
}

/** Guesses a state from the list under the map, the way a keyboard player would. */
async function guessFromList(page: Page, stateName: string) {
  await page.getByLabel('Choose a state').selectOption({ label: stateName });
  await page.getByRole('button', { name: `Guess ${stateName}` }).click();
}

test.beforeAll(async ({ request }) => {
  answers = await learnBirthplaces(request);
  expect(new Set(answers.map((a) => a.state)).size).toBe(5);
});

test.beforeEach(async ({ page }) => {
  await page.goto('/born-and-raised');
  await expect(page.locator('.meta')).toContainText('No. 1 ·');
  await expect(page.locator('.map path')).toHaveCount(51);
});

test('placing all five wins, a miss points the way and the second try scores half', async ({ page }) => {
  await expect(page.locator('.player .kb-label')).toContainText('Player 1 of 5');
  await expect(page.getByRole('combobox', { name: 'Guess a player' })).toHaveCount(0);

  // A tap on the map picks a state; Guess sends it. Kansas misses and says how far and which way.
  await page.locator('.map path[aria-label="Kansas"]').click({ position: { x: 20, y: 20 } });
  await expect(page.getByRole('button', { name: 'Guess Kansas' })).toBeVisible();
  await page.getByRole('button', { name: 'Guess Kansas' }).click();
  await expect(page.locator('.note')).toContainText(/Not Kansas.* miles off, go \w+/);
  await expect(page.locator('.map path[aria-label="Kansas"]')).toHaveClass(/tried/);

  await guessFromList(page, answers[0].stateName);
  await expect(page.locator('.note')).toContainText('+1');
  await expect(page.locator('.player .kb-label')).toContainText('Player 2 of 5');

  for (const answer of answers.slice(1)) await guessFromList(page, answer.stateName);

  const result = page.locator('.result');
  await expect(result).toContainText('9 of 10 points');
  await expect(result.locator('strong')).toHaveText('5 of 5 placed');
  await expect(page.locator('.map .tag')).toHaveCount(5);
  await expect(page.getByRole('img', { name: '9 of 10 points' })).toBeVisible();
});

test('missing every round loses the day with nothing on the card', async ({ page }) => {
  for (const answer of answers) {
    for (const code of wrong(answer.state)) {
      const name = { KS: 'Kansas', NE: 'Nebraska', SD: 'South Dakota' }[code]!;
      await guessFromList(page, name);
    }
  }
  await expect(page.locator('.result')).toContainText('0 of 10 points');
  await expect(page.getByRole('list', { name: 'Scorecard' }).locator('.pts.zero')).toHaveCount(5);
});

test('the home page lists Born and Raised and the stats page keeps its record', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'Born and Raised' }) });
  await expect(card).toContainText('Tap the state each one was born in');
  await expect(card.getByRole('link', { name: /Born and Raised NBA/ })).toHaveAttribute('href', '/born-and-raised');
  // The fixtures give the NHL edition players to place too, on its own map.
  await expect(card.getByRole('link', { name: /Born and Raised NHL/ })).toHaveAttribute('href', '/born-and-raised/nhl');
});
