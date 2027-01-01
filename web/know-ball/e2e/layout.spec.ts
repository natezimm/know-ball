import { Page, expect, test } from './support';

// The fixtures' names and records are short, and their photos never load. These answer each page with what a real day
// brings, and measure what a player would see: nothing over a face, nothing past its card, nothing lost at night.
const nextPuzzleAt = new Date(Date.now() + 3_600_000).toISOString();
const base = { league: 'nba', puzzleId: 1, number: 1, date: '2026-12-28', practice: false, answer: null, guesses: [], nextPuzzleAt, gaveUp: false };

async function open(page: Page, game: string, width: number, state: object) {
  await page.setViewportSize({ width, height: 844 });
  await page.route(`**/api/${game}/daily*`, (route) => route.fulfill({ json: { ...base, game, ...state } }));
  await page.goto(`/${game}`);
}

/** How far two boxes run into each other across the page, in pixels; 0 or less when they are apart. */
async function overlap(page: Page, left: string, right: string) {
  const a = (await page.locator(left).first().boundingBox())!;
  const b = (await page.locator(right).first().boundingBox())!;
  return Math.round(a.x + a.width - b.x);
}

// A square picture that loads, for the parts that take room only when there is one.
const LOGO = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>');

const linesOf = (el: Element) => {
  const range = document.createRange();
  range.selectNodeContents(el);
  return new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size;
};

for (const colorScheme of ['light', 'dark'] as const) {
  test(`foil on a winning card leaves its words readable, ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await open(page, 'career-path', 390, {
      maxGuesses: 6, status: 'won',
      payload: { stints: [{ team: 'Boston Celtics', abbreviation: 'BOS', fromYear: 2017, toYear: null }] },
      guesses: [{ playerId: 7, name: 'Jayson Tatum', correct: true, feedback: null, headshotUrl: null }],
      answer: { playerId: 7, name: 'Jayson Tatum', headshotUrl: null },
    });
    const shine = page.locator('.kb-result > .kb-shine');
    await expect(shine).toHaveCount(1);
    const opacity = Number(await shine.evaluate((el) => getComputedStyle(el).opacity));
    expect(opacity).toBeGreaterThan(0);
    // Pale words on dark stock drown under foil printed at full strength.
    if (colorScheme === 'dark') expect(opacity).toBeLessThanOrEqual(0.3);
  });
}

for (const width of [768, 820, 900, 960, 1024, 1280]) {
  test(`home page league tiles hold their names at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1024 });
    await page.goto('/');
    await expect(page.locator('.badge.league').first()).toBeVisible();
    const spilled = await page.locator('.badge.league').evaluateAll((tiles) => tiles
      .filter((tile) => {
        const words = document.createRange();
        words.selectNodeContents(tile);
        const box = tile.getBoundingClientRect();
        return words.getBoundingClientRect().right > box.right - 2 || words.getBoundingClientRect().left < box.left + 2;
      })
      .map((tile) => tile.textContent?.trim()));
    expect(spilled).toEqual([]);
  });
}

test("Numbers Don't Lie does not scroll sideways at 320px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto('/numbers-dont-lie');
  await expect(page.locator('.kb-wordmark')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('Pass It On keeps both ends inside their cards at 320px', async ({ page }) => {
  const stop = (abbreviation: string, from: number, to: number | null) => ({ abbreviation, team: abbreviation, from, to, logoUrl: LOGO });
  await open(page, 'pass-it-on', 320, {
    maxGuesses: 6, status: 'playing',
    payload: {
      maxLinks: 6,
      start: { playerId: 1, name: 'Amon-Ra St. Brown', headshotUrl: null, from: 2021, to: null, teams: [stop('DET', 2021, null)] },
      end: { playerId: 2, name: 'CeeDee Lamb', headshotUrl: null, from: 2020, to: null, teams: [stop('DAL', 2020, null), stop('WAS', 2018, 2019)] },
    },
  });
  await expect(page.locator('.end')).toHaveCount(2);
  const spill = await page.locator('.end').evaluateAll((cards) => cards.map((card) => {
    const box = card.getBoundingClientRect();
    const range = document.createRange();
    return Math.max(...[...card.querySelectorAll('b, small, li')].map((part) => {
      range.selectNodeContents(part);
      const text = range.getBoundingClientRect();
      const inner = part.getBoundingClientRect();
      return Math.max(text.right, inner.right) - (box.right - 7);
    }));
  }));
  for (const px of spill) expect(px).toBeLessThanOrEqual(0);
});

for (const width of [320, 390]) {
  test(`Draft Class ranks stand clear of the faces at ${width}px`, async ({ page }) => {
    const players = ['Dwyane Wade', 'LeBron James', 'Carmelo Anthony', 'Chris Bosh', 'Kirk Hinrich']
      .map((name, i) => ({ playerId: i + 1, name, headshotUrl: null, position: 'G', college: 'Georgia Tech' }));
    await open(page, 'draft-class', width, { maxGuesses: 3, status: 'playing', payload: { year: 2003, players } });
    await expect(page.locator('.slot')).toHaveCount(5);
    const over = await page.locator('.slot').evaluateAll((slots) => slots.map((slot) => {
      const range = document.createRange();
      range.selectNodeContents(slot.querySelector('.rank')!);
      return range.getBoundingClientRect().right - slot.querySelector('app-avatar')!.getBoundingClientRect().left;
    }));
    for (const px of over) expect(px).toBeLessThanOrEqual(-4);
  });

  test(`Both Benches shows a whole name and a clear face in a finished square at ${width}px`, async ({ page }) => {
    const team = (code: string, name: string) => ({ code, name, abbreviation: code, logoUrl: null });
    const names = ['Klay Thompson', 'Tristan Thompson', 'Jason Thompson', 'Mychal Thompson', 'David Thompson', 'LaSalle Thompson', 'Ray Allen', 'Rajon Rondo', 'Al Horford'];
    await page.route('**/api/both-benches/1/crowd', (route) => route.fulfill({ json: {
      plays: 25, deepCuts: 136, squares: names.map((name, square) => ({ square, filled: 25, percent: 100, mine: { playerId: square + 1, name, headshotUrl: null, count: 25 }, popular: [] })),
    } }));
    await open(page, 'both-benches', width, {
      maxGuesses: 3, status: 'won',
      payload: {
        rows: [team('GSW', 'Golden State Warriors'), team('CLE', 'Cleveland Cavaliers'), team('SAC', 'Sacramento Kings')],
        columns: [team('BOS', 'Boston Celtics'), team('LAL', 'Los Angeles Lakers'), team('DAL', 'Dallas Mavericks')],
      },
      guesses: names.map((name, i) => ({ playerId: i + 1, name, correct: true, place: String(i), headshotUrl: null, feedback: { square: i, row: true, column: true } })),
      answer: { squares: names.map((_, square) => ({ square, count: 41, best: [] })) },
    });
    await expect(page.locator('.cell .pct')).toHaveCount(9);
    expect(await overlap(page, '.cell app-avatar', '.cell .pct')).toBeLessThanOrEqual(0);
    // First name and surname, with "Thompson" never cut in two.
    expect(await page.locator('.cell .nm').first().evaluate(linesOf)).toBe(2);
  });
}

test('Who Had More keeps the number, the date and ten dots on one line at 320px', async ({ page }) => {
  const player = (playerId: number, name: string) => ({ playerId, name, headshotUrl: null, position: 'G', fromYear: 2010, toYear: 2020 });
  await open(page, 'who-had-more', 320, {
    maxGuesses: 10, status: 'playing',
    payload: { rounds: Array.from({ length: 10 }, () => ({ stat: 'Career points', players: [player(1, 'Ray Allen'), player(2, 'Al Horford')] })) },
  });
  const label = page.locator('.kb-meta .kb-label').first();
  await expect(label).toBeVisible();
  expect(await label.evaluate(linesOf)).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('Team Photo prints the position below the face', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/team-photo');
  const face = (await page.locator('.spot').first().boundingBox())!;
  const chip = (await page.locator('.pos').first().boundingBox())!;
  expect(chip.y).toBeGreaterThan(face.y + face.height / 3);
});

test('Born and Raised pins can be read on a phone', async ({ page }) => {
  const place = { state: 'OH', stateName: 'Ohio', place: 'Akron, Ohio', latitude: 41.08, longitude: -81.52 };
  const players = Array.from({ length: 5 }, (_, i) => ({ playerId: i + 1, name: `Player ${i + 1}`, headshotUrl: null, position: 'F', fromYear: 2003, toYear: 2026, college: null }));
  await open(page, 'born-and-raised', 390, {
    maxGuesses: 10, status: 'playing', payload: { players },
    guesses: [{ playerId: 1, name: 'Player 1', correct: true, feedback: { round: 0, state: 'OH', points: 2, answer: place }, headshotUrl: null }],
  });
  const tag = page.locator('.pin .tag circle').first();
  await expect(tag).toBeVisible();
  expect((await tag.boundingBox())!.width).toBeGreaterThanOrEqual(13);
  // Alaska's islands run past the map's left edge and must not be drawn, or tapped, on the page beside it.
  const beside = await page.locator('.map svg').evaluate((svg) => {
    svg.scrollIntoView({ block: 'center' });
    const box = svg.getBoundingClientRect();
    let found = 0;
    for (let x = box.left - 18; x < box.left - 1; x++) {
      for (let y = box.top; y < box.bottom; y++) if (document.elementFromPoint(x, y)?.tagName === 'path') found++;
    }
    return found;
  });
  expect(beside).toBe(0);
});

for (const width of [320, 390, 1280]) {
  test(`a miss in Born and Raised leaves the map and the buttons where they were at ${width}px`, async ({ page }) => {
    const players = Array.from({ length: 5 }, (_, i) => ({ playerId: i + 1, name: `Player ${i + 1}`, headshotUrl: null, position: 'F', fromYear: 2003, toYear: 2026, college: null }));
    const start = { maxGuesses: 10, status: 'playing', payload: { players }, guesses: [] as object[] };
    await open(page, 'born-and-raised', width, start);
    const tops = () => page.evaluate(() => ['.map', '.small', '.pick'].map((s) => Math.round(document.querySelector(s)!.getBoundingClientRect().top + scrollY)));
    await expect(page.locator('.pick')).toBeVisible();
    const before = await tops();
    await open(page, 'born-and-raised', width, {
      ...start,
      guesses: [{ playerId: 1, name: 'Massachusetts', place: 'MA', correct: false, headshotUrl: null, feedback: { round: 0, state: 'MA', miles: 1234, direction: 'northwest', nextDoor: true } }],
    });
    await expect(page.locator('.note')).toContainText('1,234 miles off');
    expect(await tops()).toEqual(before);
  });
}

test('Letter Jacket shows all four numbers in its statistics at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  // A perfect record has the widest number there is.
  await page.route('**/api/me/stats', (route) => route.fulfill({ json: [{
    game: 'letter-jacket', league: 'nba', name: 'Letter Jacket', maxGuesses: 6,
    played: 120, wins: 120, currentStreak: 120, bestStreak: 120, distribution: [0, 10, 40, 40, 20, 10],
  }] }));
  await page.goto('/letter-jacket');
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const stats = page.locator('.stats.four');
  await expect(stats).toBeVisible();
  await expect(stats).toContainText('100%');
  expect(await stats.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
  const spilled = await stats.locator('dd, dt').evaluateAll((parts) => parts.filter((part) => part.scrollWidth > part.clientWidth).map((part) => part.textContent));
  expect(spilled).toEqual([]);
});

for (const width of [320, 390, 1280]) {
  test(`Scouting Report keeps its column names below the site bar while scrolling at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 500 });
    await page.goto('/scouting-report');
    await expect(page.locator('.cols')).toBeVisible();
    // Eight guesses make the board taller than a phone; stretch it instead of playing them.
    await page.locator('.board').evaluate((board: HTMLElement) => {
      board.style.minHeight = '1500px';
      board.style.alignContent = 'start';
      window.scrollTo(0, 500);
    });
    const bar = (await page.locator('.bar').boundingBox())!;
    const names = (await page.locator('.cols span').first().boundingBox())!;
    expect(names.y).toBeGreaterThanOrEqual(bar.y + bar.height + 4);
  });
}

test('a very long guess with no match wraps instead of widening the page', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/scouting-report');
  await page.getByRole('combobox').fill('x'.repeat(300));
  await expect(page.getByText(/No players match/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});
