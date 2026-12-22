import { randomUUID } from 'node:crypto';
import { expect, test } from './support';

interface BornState {
  puzzleId: number;
  status: string;
  guesses: { feedback: { answer?: { state: string; stateName: string } } }[];
}

// Nunavut and Yukon are nobody's birthplace in the NHL fixtures (e2e/wikidata-fixtures.mjs), so these always miss.
const MISSES = ['NU', 'YT'];

test('the NHL edition plays on a map of Canada and the US, and placing all five wins', async ({ page, request }) => {
  // Learn today's five by missing every round through the API as a throwaway player: the second miss names the answer.
  const headers = { 'X-Anon-Id': `e2e-${randomUUID()}` };
  let state: BornState = await (await request.get('/api/born-and-raised/daily?league=nhl', { headers })).json();
  const answers: { state: string; stateName: string }[] = [];
  for (let round = 0; round < 5; round++) {
    for (const code of MISSES) {
      const response = await request.post(`/api/born-and-raised/${state.puzzleId}/guess`, { headers, data: { state: code } });
      expect(response.ok()).toBe(true);
      state = await response.json();
    }
    answers.push(state.guesses.at(-1)!.feedback.answer!);
  }
  expect(state.status).toBe('lost');
  // Both countries every day: the fixtures' Finn is never one of them.
  const provinces = answers.filter((a) => ['ON', 'SK', 'AB', 'NS'].includes(a.state)).length;
  expect(provinces).toBeGreaterThanOrEqual(2);
  expect(provinces).toBeLessThanOrEqual(3);

  await page.goto('/born-and-raised/nhl');
  await expect(page.locator('.meta')).toContainText('No. 1 ·');
  await expect(page.getByRole('group', { name: 'Map of Canada and the United States' })).toBeVisible();
  await expect(page.locator('.map path')).toHaveCount(63);
  await expect(page.getByRole('group', { name: 'Small provinces and states' }).getByRole('button', { name: 'PE' })).toBeVisible();

  // A province is tapped like a state, and a miss says how far off and which way.
  await page.locator('.map path[aria-label="Nunavut"]').click({ position: { x: 30, y: 30 } });
  await page.getByRole('button', { name: 'Guess Nunavut' }).click();
  await expect(page.locator('.note')).toContainText(/Not Nunavut.* miles off, go \w+/);

  for (const [i, answer] of answers.entries()) {
    await page.getByLabel('Choose a province or state').selectOption({ label: answer.stateName });
    await page.getByRole('button', { name: `Guess ${answer.stateName}` }).click();
    if (i === 0) await expect(page.locator('.note')).toContainText('+1');
  }
  const result = page.locator('.result');
  await expect(result).toContainText('9 of 10 points');
  await expect(page.locator('.map .tag')).toHaveCount(5);
});
