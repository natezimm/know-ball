import { expect, test } from './support';

// Real cards are wider than the fixtures': a quarterback's seven columns, five-digit totals and an award stamp in the
// middle of his career. Names are long too. These answer the page with such a puzzle, and check that a phone shows it whole.
const nextPuzzleAt = new Date(Date.now() + 3_600_000).toISOString();
const base = { league: 'nfl', puzzleId: 1, number: 1, date: '2026-12-24', practice: false, guesses: [], answer: null, nextPuzzleAt, gaveUp: false };
const stamps = ['OROY', null, 'Pro Bowl', null, 'Pro Bowl', 'SB MVP', 'All-Pro 2nd', null, 'MVP', null];

for (const width of [320, 350, 375, 390, 430]) {
  test(`a quarterback's whole card stays inside its frame at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('**/api/back-of-the-card/daily*', (route) => route.fulfill({ json: {
      ...base, game: 'back-of-the-card', maxGuesses: 5, status: 'lost', gaveUp: true,
      payload: {
        columns: [{ label: 'Cmp%', decimals: 1 }, { label: 'Yds', decimals: 0 }, { label: 'TD', decimals: 0 }, { label: 'Int', decimals: 0 }],
        seasons: stamps.map((_, i) => ({ season: 2008 + i, games: 16, values: [66.1, 4694, 28, 14] })),
        career: { seasons: 10, games: 234, values: [65.6, 62792, 381, 183] }, splitYears: false,
      },
      clues: {
        steps: ['Teams', 'Position', 'Awards', 'Draft'].map((label) => ({ label, open: true })),
        teams: stamps.map((_, i) => (i === 6 ? 'ATL/IND' : 'ATL')), position: 'QB', height: '6′4″', stamps,
        drafted: '2008, pick 3', origin: { label: 'College', value: 'Boston College' },
      },
      answer: { playerId: 7, name: 'Matt Ryan', headshotUrl: null },
    } }));
    await page.goto('/back-of-the-card/nfl');
    await expect(page.locator('.back tfoot')).toContainText('62,792');

    const spill = await page.locator('.back').evaluate((card) => {
      const inside = card.getBoundingClientRect().right - parseFloat(getComputedStyle(card).borderRightWidth);
      return Math.max(...[...card.children].map((part) => part.getBoundingClientRect().right)) - inside;
    });
    expect(spill).toBeLessThanOrEqual(0);
  });
}

test('a long surname is not cut in two in Who Had More at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const player = (playerId: number, name: string) => ({ playerId, name, headshotUrl: null, position: 'QB', fromYear: 2017, toYear: 2026 });
  await page.route('**/api/who-had-more/daily*', (route) => route.fulfill({ json: {
    ...base, game: 'who-had-more', maxGuesses: 10, status: 'playing',
    payload: { rounds: Array.from({ length: 10 }, () => ({ stat: 'Career rushing yards', players: [player(1, 'Patrick Mahomes'), player(2, 'Juan Marichal')] })) },
  } }));
  await page.goto('/who-had-more/nfl');
  const names = page.locator('.side b');
  await expect(names).toHaveCount(2);
  // First name and surname: two lines, not three.
  for (const name of await names.all()) {
    expect(await name.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight)))).toBe(2);
  }
});
