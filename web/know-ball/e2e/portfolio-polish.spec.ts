import { expect, test } from './support';

test('portfolio navigation, metadata and social preview describe the game site', async ({ page, request }) => {
  await page.goto('/');
  // The same three links on every page, with the one you are on marked.
  const main = page.getByRole('navigation', { name: 'Main', exact: true });
  await expect(main.getByRole('link')).toHaveText(['Games', 'Stats', 'About']);
  await expect(main.getByRole('link', { name: 'Games' })).toHaveAttribute('aria-current', 'page');
  await page.goto('/letter-jacket');
  await main.getByRole('link', { name: 'Games' }).click();
  await expect(page).toHaveURL(/\/$/);
  const footer = page.getByRole('contentinfo');
  await expect(footer.getByRole('link', { name: 'Nathan Zimmerman' })).toHaveAttribute('href', 'https://www.nathanzimmerman.com/');
  await expect(footer.getByRole('link', { name: 'GitHub' })).toHaveAttribute('href', 'https://github.com/natezimm/know-ball');
  await expect(footer.getByRole('link')).toHaveText(['Nathan Zimmerman', 'About', 'Privacy', 'Your stats', 'Report a problem', 'GitHub']);
  // Link previews are read from the page as first served, so load the home page afresh.
  await page.goto('/');
  await expect(page.locator('meta[name="description"]')).not.toHaveAttribute('content', /photo/);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', 'https://knowball.nathanzimmerman.com/social-card.png');
  const image = await request.get('/social-card.png');
  expect(image.ok()).toBe(true);
  expect(image.headers()['content-type']).toContain('image/png');
  const bytes = await image.body();
  expect(bytes.readUInt32BE(16)).toBe(1200);
  expect(bytes.readUInt32BE(20)).toBe(630);

  // A game's address previews with its own card, written by the server for sites that do not run the app.
  const shell = await (await request.get('/back-of-the-card/nfl')).text();
  expect(shell).toContain('content="https://knowball.nathanzimmerman.com/social/back-of-the-card.png"');
  expect((await request.get('/social/back-of-the-card.png')).ok()).toBe(true);
});

test('an address that is no page shows the 404 page with a 404 status', async ({ page }) => {
  const response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
  await expect(page).toHaveTitle('Page not found — Know Ball');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('out of bounds');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await page.getByRole('link', { name: 'All games' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('search engines get a robots file, a sitemap and one address per game', async ({ page, request }) => {
  const robots = await request.get('/robots.txt');
  expect(robots.headers()['content-type']).toContain('text/plain');
  expect(await robots.text()).toContain('Sitemap: https://knowball.nathanzimmerman.com/sitemap.xml');
  // A noindex page has to stay crawlable, or crawlers never see the tag.
  expect(await robots.text()).not.toContain('Disallow: /mockups');
  const sitemap = await request.get('/sitemap.xml');
  expect(await sitemap.text()).toContain('<loc>https://knowball.nathanzimmerman.com/career-path</loc>');

  await page.goto('/career-path');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://knowball.nathanzimmerman.com/career-path');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /^Career Path:/);

  await page.goto('/mockups');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
});

test("Numbers Don't Lie says what it is to a crawler that cannot reach the API", async ({ page }) => {
  // robots.txt keeps crawlers off /api/, so this is what Google renders. A heading and an error alone read as a soft 404.
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/numbers-dont-lie');
  await expect(page).toHaveTitle("Numbers Don't Lie — Know Ball");
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /^Numbers Don't Lie:/);
  await expect(page.getByRole('heading', { level: 1, name: "Numbers Don't Lie" })).toBeVisible();
  await expect(page.locator('.intro')).toContainText('Five questions a day about sports records');
});

test('every game page in the sitemap says what it is to a crawler that cannot reach the API', async ({ page, request }) => {
  // Without its description on the page, every game and league renders for Google as the same "could not be loaded" page.
  test.setTimeout(120_000);
  const sitemap = await (await request.get('/sitemap.xml')).text();
  const paths = [...sitemap.matchAll(/<loc>https:\/\/knowball\.nathanzimmerman\.com(\/[^<]+)<\/loc>/g)].map((m) => m[1]).filter((p) => p !== '/about');
  expect(paths.length).toBeGreaterThan(40);
  await page.route('**/api/**', (route) => route.abort());
  const seen = new Set<string>();
  for (const path of paths) {
    await page.goto(path);
    const intro = page.locator('.intro');
    await expect(intro, path).toBeVisible();
    seen.add((await intro.innerText()).trim());
    // One line above an error is still thin, so the rules are on the page too, not only in the closed How to play dialog.
    const rules = page.locator('.kb-rules');
    await expect(rules.getByRole('heading', { name: 'How to play' }), path).toBeVisible();
    expect((await rules.innerText()).length, path).toBeGreaterThan(300);
  }
  expect(seen.size).toBe(paths.length);
});

test('the first archive entry opens its explicit puzzle even from the daily URL', async ({ page }) => {
  const daily = page.waitForResponse((r) => r.url().endsWith('/api/scouting-report/daily'));
  await page.goto('/scouting-report');
  const state = await (await daily).json();
  await page.route('**/api/scouting-report/archive', (route) => route.fulfill({ json: [
    { puzzleId: state.puzzleId, number: state.number, date: state.date, status: 'new', guesses: 0 },
  ] }));
  await page.getByRole('button', { name: 'Past puzzles' }).click();
  const puzzle = page.waitForResponse((r) => r.url().endsWith(`/api/scouting-report/puzzles/${state.puzzleId}`));
  await page.getByRole('dialog', { name: 'Past puzzles' }).getByRole('link').first().click();
  await expect(page).toHaveURL(new RegExp(`/scouting-report/puzzle/${state.puzzleId}$`));
  expect((await puzzle).ok()).toBe(true);
  await expect(page.getByRole('combobox', { name: 'Guess a player' })).toBeVisible();
});

test('a small visual viewport keeps the search results above the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), { height: innerHeight, offsetTop: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { value: viewport, configurable: true });
  });
  await page.goto('/scouting-report');
  const box = page.getByRole('combobox', { name: 'Guess a player' });
  await box.fill('j');
  await page.evaluate(() => {
    const viewport = window.visualViewport!;
    Object.assign(viewport, { height: 340 });
    viewport.dispatchEvent(new Event('resize'));
  });
  await box.fill('ja');
  await expect(page.getByRole('listbox')).toBeVisible();
  await expect.poll(async () => {
    const banner = (await page.locator('#site-header').boundingBox())!;
    const list = (await page.getByRole('listbox').boundingBox())!;
    const input = (await box.boundingBox())!;
    return input.y >= banner.y + banner.height && list.y >= input.y + input.height && list.y + list.height <= 340;
  }).toBe(true);
  await expect(page.getByRole('option').first()).toBeVisible();
});

test('unaccented searches find accented player names in every player game', async ({ page }) => {
  for (const slug of ['scouting-report', 'career-path', 'back-of-the-card', 'team-photo', 'pass-it-on', 'trophy-room']) {
    await page.goto(`/${slug}`);
    const box = page.getByRole('combobox', { name: 'Guess a player' });
    for (const [query, name] of [['jokic', 'Nikola Jokić'], ['doncic', 'Luka Dončić']]) {
      await box.fill(query);
      await expect(page.getByRole('option').filter({ hasText: name })).toBeVisible();
    }
  }
});

for (const action of ['4 letters', 'New game']) {
  test(`Letter Jacket confirms abandonment before ${action} and records the loss only when accepted`, async ({ page }) => {
    await page.goto('/letter-jacket/practice');
    await expect(page.locator('.status')).toHaveText('Guess 1 of 6');
    await page.keyboard.type('about');
    await page.keyboard.press('Enter');
    await expect(page.locator('.status')).toHaveText('Guess 2 of 6');
    const confirm = page.getByRole('dialog', { name: 'Start a new word?' });
    await page.getByRole('button', { name: action, exact: true }).click();
    await expect(confirm).toContainText('counts as a loss');
    await confirm.getByRole('button', { name: 'Keep playing' }).click();
    await expect(confirm).toBeHidden();
    await expect(page.locator('.status')).toHaveText('Guess 2 of 6');
    await page.getByRole('button', { name: action, exact: true }).click();
    await confirm.getByRole('button', { name: 'Start new word' }).click();
    await expect(page.locator('.status')).toHaveText('Guess 1 of 6');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('knowball.letter-jacket.stats')!).byLength['5'])).toMatchObject({ totalGames: 1, wins: 0 });
  });
}

for (const endpoint of ['guesses', 'hint']) {
  test(`an expired Letter Jacket ${endpoint} offers recovery without recording a loss`, async ({ page }) => {
    await page.goto('/letter-jacket/practice');
    await expect(page.locator('.status')).toHaveText('Guess 1 of 6');
    await page.route(`**/api/letter-jacket/games/*/${endpoint}`, (route) => route.fulfill({ status: 404, json: { error: 'Game not found or expired' } }));
    if (endpoint === 'guesses') {
      await page.keyboard.type('about');
      await page.keyboard.press('Enter');
    } else {
      await page.getByRole('button', { name: 'Category', exact: true }).click();
      await page.getByRole('button', { name: 'Reveal category' }).click();
      await expect(page.locator('dialog[open]')).toHaveCount(0);
    }
    await expect(page.getByRole('alert')).toContainText('Your stats are unchanged');
    await page.getByRole('button', { name: 'Start a fresh game' }).click();
    await expect(page.locator('.status')).toHaveText('Guess 1 of 6');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.getByRole('button', { name: 'Stats', exact: true }).click();
    await expect(page.getByRole('dialog', { name: /Statistics/ }).locator('.stats div', { hasText: 'Played' }).locator('dd')).toHaveText('0');
  });
}
