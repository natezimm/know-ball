import { expect, test } from './support';

const origin = 'https://knowball.nathanzimmerman.com';

test('each sitemap URL serves its own canonical before Angular runs', async ({ request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text();
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  expect(urls).toContain(origin + '/both-benches/nfl');
  expect(urls).toContain(origin + '/trophy-room/mlb');
  expect(urls).not.toContain(origin + '/stats');
  for (const url of urls) {
    const response = await request.get(new URL(url).pathname, { maxRedirects: 0 });
    expect(response.status(), url).toBe(200);
    const html = await response.text();
    expect(html.match(/<link rel="canonical"[^>]*>/g), url).toEqual([`<link rel="canonical" href="${url}">`]);
    expect(html).toContain(`property="og:url" content="${url}"`);
    expect(html).not.toContain('noindex');
  }
});

for (const [path, title, clue] of [
  ['/both-benches/nfl', 'Both Benches NFL', 'three NFL teams across'],
  ['/trophy-room/mlb', 'Trophy Room MLB', 'Cy Youngs'],
]) {
  test(`${title} describes the daily game without a working API`, async ({ page, request }) => {
    const html = await (await request.get(path + '?share=1', { maxRedirects: 0 })).text();
    expect(html).toContain(`<title>${title} — Know Ball</title>`);
    expect(html).toContain(`rel="canonical" href="${origin}${path}"`);
    expect(html.match(/<meta name="description"[^>]*>/)?.[0]).toContain(clue);

    await page.route('**/api/**', (route) => route.abort());
    await page.goto(path + '?share=1');
    await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible();
    await expect(page.locator('section.game')).toContainText(clue);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', origin + path);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', new RegExp(clue));
    await page.getByRole('navigation', { name: 'Main', exact: true }).getByRole('link', { name: 'Games' }).click();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', origin + '/');
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /^Daily sports trivia/);
  });
}
