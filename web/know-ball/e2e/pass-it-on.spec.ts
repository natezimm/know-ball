import { APIRequestContext } from '@playwright/test';
import { Player, asPlayer, expect, guessPlayer, players, test } from './support';

interface Learned {
  start: string;
  end: string;
  /** The shortest chain after the start player, the end player last. */
  chain: Player[];
  /** Players who never played with the start player. */
  strangers: Player[];
}

/**
 * Learns today's chain through the API. Each candidate is tried as the first guess of a throwaway player, so it is
 * judged against the start player alone; three that miss then lose a round, which reveals the shortest chain.
 */
async function learnChain(request: APIRequestContext): Promise<Learned> {
  const pool = await players(request, true);
  const strangers: Player[] = [];
  let start = '';
  let end = '';
  for (const player of pool) {
    const api = await asPlayer(request);
    const daily = await api.daily('pass-it-on');
    const payload = (daily as unknown as { payload: { start: { playerId: number; name: string }; end: { playerId: number; name: string } } }).payload;
    ({ name: start } = payload.start);
    ({ name: end } = payload.end);
    if (player.id === payload.start.playerId || player.id === payload.end.playerId) continue;
    const state = await api.guess('pass-it-on', daily.puzzleId, player.id);
    if (state.guesses[0].feedback?.['notTeammate']) strangers.push(player);
    if (strangers.length === 3) break;
  }
  expect(strangers).toHaveLength(3);

  const api = await asPlayer(request);
  let state = await api.daily('pass-it-on');
  for (const player of strangers) state = await api.guess('pass-it-on', state.puzzleId, player.id);
  expect(state.status).toBe('lost');
  const answer = state.answer as unknown as { path: { playerId: number; name: string }[] };
  const chain = answer.path.slice(1).map((s) => ({ id: s.playerId, fullName: s.name }));
  return { start, end, chain, strangers };
}

let learned: Learned;

test.beforeAll(async ({ request }) => {
  learned = await learnChain(request);
});

test.beforeEach(async ({ page }) => {
  await page.goto('/pass-it-on');
  await expect(page.locator('.meta')).toContainText('No. 1 ·');
  await expect(page.locator('.end b')).toHaveText([learned.start, learned.end]);
});

test('passing along the shortest chain wins at par', async ({ page }) => {
  await expect(page.getByRole('combobox', { name: 'Guess a player' })).toHaveAttribute('placeholder', `Teammate of ${learned.start}`);

  for (const [i, player] of learned.chain.entries()) {
    await guessPlayer(page, player.fullName);
    if (i < learned.chain.length - 1) {
      await expect(page.getByText(`${i + 1} of 6 links used`)).toBeVisible();
      await expect(page.locator('.link.current b')).toHaveText(player.fullName);
    }
  }

  const par = learned.chain.length;
  const result = page.locator('.result');
  await expect(result).toContainText(`Linked in ${par} · par ${par}`);
  await expect(result.locator('strong')).toHaveText(`${learned.start} to ${learned.end}`);
  await expect(page.getByRole('region', { name: 'The shortest chain' }).getByRole('listitem')).toHaveCount(par + 1);
  await expect(page.getByRole('img', { name: '0 of 3 misses used' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Guess a player' })).toHaveCount(0);
});

test('a stranger is a miss with a team to try, and three lose', async ({ page }) => {
  await guessPlayer(page, learned.strangers[0].fullName);
  await expect(page.locator('.note')).toContainText(`${learned.strangers[0].fullName} never played with ${learned.start} · miss`);
  await expect(page.locator('.hint')).toHaveText(/^Try the .+\.$/);
  await expect(page.getByRole('img', { name: '1 of 3 misses used' })).toBeVisible();

  // The same wrong name again costs nothing.
  await guessPlayer(page, learned.strangers[0].fullName);
  await expect(page.locator('.note')).toContainText('already · no miss');
  await expect(page.getByRole('img', { name: '1 of 3 misses used' })).toBeVisible();

  await guessPlayer(page, learned.strangers[1].fullName);
  await guessPlayer(page, learned.strangers[2].fullName);
  await expect(page.locator('.result')).toContainText('Out of misses');
  await expect(page.getByRole('region', { name: 'The shortest chain' })).toBeVisible();
});
