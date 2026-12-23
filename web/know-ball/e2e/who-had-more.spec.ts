import { APIRequestContext } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { expect, test } from './support';

interface MatchupState {
  puzzleId: number;
  status: string;
  payload: { rounds: { stat: string; players: { name: string }[] }[] };
  answer: { rounds: { winner: number }[] } | null;
}

let winners: number[];
let names: string[][];

/**
 * Learns today's winners as a throwaway player: picks the left side until the day is over, and then the answer names
 * the winner of every matchup.
 */
async function learnWinners(request: APIRequestContext) {
  const headers = { 'X-Anon-Id': `e2e-${randomUUID()}` };
  let state: MatchupState = await (await request.get('/api/who-had-more/daily', { headers })).json();
  names = state.payload.rounds.map((r) => r.players.map((p) => p.name));
  while (!state.answer) {
    const response = await request.post(`/api/who-had-more/${state.puzzleId}/guess`, { headers, data: { pick: 'A' } });
    expect(response.ok()).toBe(true);
    state = await response.json();
  }
  return state.answer.rounds.map((r) => r.winner);
}

test.beforeAll(async ({ request }) => {
  winners = await learnWinners(request);
  expect(winners.length).toBe(10);
});

test.beforeEach(async ({ page }) => {
  await page.goto('/who-had-more');
  await expect(page.locator('.meta')).toContainText('No. 1 ·');
  await expect(page.locator('.side')).toHaveCount(2);
});

test('ten right picks in a row is a perfect day', async ({ page }) => {
  await expect(page.getByRole('combobox', { name: 'Guess a player' })).toHaveCount(0);
  await expect(page.locator('.sign')).toContainText('Matchup 1 of 10');

  for (let round = 0; round < 10; round++) {
    await expect(page.locator('.sign .kb-label').first()).toHaveText(`Matchup ${round + 1} of 10`);
    await page.getByRole('button', { name: names[round][winners[round]] }).click();
    if (round < 9) await expect(page.locator('.note')).toContainText('Right ·');
  }

  const result = page.locator('.result');
  await expect(result).toContainText('10 of 10 points');
  await expect(result.locator('strong')).toHaveText('A perfect ten');
  await expect(page.getByRole('list', { name: 'Every matchup' }).locator('li')).toHaveCount(10);
});

test('one miss is forgiven, the second ends the day, and under five right is a loss', async ({ page }) => {
  await page.getByRole('button', { name: names[0][winners[0]] }).click();
  await expect(page.locator('.run')).toHaveText('1 right');
  await page.getByRole('button', { name: names[1][1 - winners[1]] }).click();
  await expect(page.locator('.lives')).toHaveText('1 miss left');
  await expect(page.locator('.sign .kb-label').first()).toHaveText('Matchup 3 of 10');
  await page.getByRole('button', { name: names[2][1 - winners[2]] }).click();

  await expect(page.locator('.note')).toContainText(`Not ${names[2][1 - winners[2]]}`);
  await expect(page.locator('.result')).toContainText('1 of 10 points');
  await expect(page.locator('.side')).toHaveCount(0);
  const tape = page.getByRole('list', { name: 'Every matchup' });
  await expect(tape.locator('li.miss')).toHaveCount(2);
  await expect(tape.locator('li.unplayed')).toHaveCount(7);
});

test('the home page lists Who Had More', async ({ page }) => {
  await page.goto('/');
  const card = page.locator('.card', { has: page.getByRole('heading', { name: 'Who Had More' }) });
  await expect(card).toContainText('Two players, one stat');
  await expect(card.getByRole('link')).toHaveAttribute('href', '/who-had-more');
});
