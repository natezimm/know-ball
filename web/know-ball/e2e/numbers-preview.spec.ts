import { expect, test } from './support';

test('the quiz opens and saves daily feedback across reloads', async ({ page }) => {
  // Keep the answered radio visible briefly after Next, reproducing the CI race.
  await page.route('**/api/numbers-dont-lie/quizzes/*/continue', async route => {
    const response = await route.fetch();
    await new Promise(resolve => setTimeout(resolve, 150));
    await route.fulfill({ response });
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto('/');
  await expect(page.getByRole('list',{name:'Games'}).getByRole('heading',{level:2})).toHaveCount(14);
  await page.getByRole('link',{name:"Numbers Don't Lie: Play today's quiz"}).click();
  await expect(page.getByRole('heading',{name:"Numbers Don't Lie",exact:true})).toBeVisible();
  for(let i=0;i<5;i++) {
    await expect(page.getByText(new RegExp(`Question ${i + 1} of 5$`))).toBeVisible();
    // Daily questions are career-long, so the header names the topic rather than asking for a season.
    await expect(page.getByText(new RegExp(`^[A-Z]{3} · (History|Nicknames) · Question ${i + 1} of 5$`))).toBeVisible();
    await expect(page.getByRole('radio').first()).toBeEnabled();
    await page.getByRole('radio').first().check();
    await page.getByRole('button',{name:'Lock in answer'}).click();
    await expect(page.locator('.feedback')).toBeVisible();
    // The verdict is scrolled into view on a phone and marks the answer in the list.
    await expect(page.locator('.verdict')).toBeInViewport();
    await expect(page.locator('.verdict h3')).toHaveText(/^(Correct!|Not quite\.)$/);
    await expect(page.locator('.choice.is-answer')).toHaveCount(1);
    await expect(page.locator('.choice.is-answer')).toContainText('Answer');
    await page.reload();
    await expect(page.locator('.feedback')).toBeVisible();
    await page.getByRole('button',{name:i===4?'See results':'Next question'}).click();
  }
  await expect(page.locator('.score')).toBeVisible();
  await expect(page.getByText(/Daily streak: 1 day/)).toBeVisible();
  await page.reload();
  await expect(page.locator('.score')).toBeVisible();
  // The home page now shows the day's score and streak on the quiz's card.
  await page.goto('/');
  const card = page.getByRole('listitem').filter({hasText:"Numbers Don't Lie"});
  await expect(card.getByRole('link',{name:/Numbers Don't Lie: Scored \d of 5/})).toBeVisible();
  await expect(card.getByLabel('1-day streak')).toBeVisible();
  // On a phone the second game is on screen without scrolling.
  await expect(page.getByRole('heading',{name:'Scouting Report'})).toBeInViewport();
  await card.getByRole('link').click();
  await expect(page.locator('.score')).toBeVisible();
  await page.getByRole('button',{name:'Customize practice'}).click();
  for(const name of ['NFL','MLB','NHL']) await page.getByRole('checkbox',{name,exact:true}).uncheck();
  await page.getByRole('button',{name:'Start practice'}).click();
  await expect(page.getByText(/NBA · .*Question 1 of 5/)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/NBA · .*Question 1 of 5/)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('old preview URL redirects to the server-backed game', async ({page,request})=>{
  await page.goto('/preview/numbers-dont-lie/index.html?ngsw-bypass=true');
  await expect(page).toHaveURL(/numbers-dont-lie\?round=/);
  const response=await request.get('/preview/numbers-dont-lie/questions.json');
  expect(response.status()).toBe(404);
});

test('practice keeps topic and year filters on reload and makes exhausted replay explicit', async ({ page }) => {
  await page.goto('/numbers-dont-lie');
  await expect(page.getByRole('button', { name: 'Practice', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  for (const name of ['NFL', 'MLB', 'NHL']) await page.getByRole('checkbox', { name, exact: true }).uncheck();
  await page.getByText('Customize topics and years', { exact: true }).click();
  for (const name of ['history', 'nicknames', 'awards', 'teams']) await page.getByRole('checkbox', { name, exact: true }).uncheck();
  await page.getByLabel('From season year').fill('1991');
  await page.getByLabel('Through season year').fill('2015');
  await expect(page.locator('.filter-summary')).toHaveText('NBA · Playoff Moments · 1991–2015');
  await expect(page.getByText(/questions? (you haven't seen )?match/)).toBeVisible();
  const repeat = page.getByRole('checkbox', { name: 'Allow previously included facts for this round' });
  if (await repeat.isVisible()) await repeat.check(); // Today's shared quiz may reserve one of these facts.
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  await expect(page.getByText(/NBA · .*Question 1 of 5/)).toBeVisible();
  await page.reload();
  await expect(page.locator('.filter-summary')).toHaveText('NBA · Playoff Moments · 1991–2015');
  for (let i = 0; i < 5; i++) {
    await expect(page.getByText(new RegExp(`Question ${i + 1} of 5$`))).toBeVisible();
    await expect(page.getByRole('radio').first()).toBeEnabled();
    await page.getByRole('radio').first().check();
    await page.getByRole('button', { name: 'Lock in answer' }).click();
    await expect(page.locator('.feedback')).toBeVisible();
    await page.getByRole('button', { name: i === 4 ? 'See results' : 'Next question' }).click();
  }
  await expect(page.locator('.score')).toBeVisible();
  await page.getByRole('button', { name: 'Practice round' }).click();
  await expect(page.getByRole('heading', { name: 'Choose your practice' })).toBeVisible();
  await expect(page.locator('.filter-summary')).toHaveText('NBA · Playoff Moments · 1991–2015');
  await expect(page.getByRole('button', { name: 'Start practice', exact: true })).toBeDisabled();
  await expect(repeat).not.toBeChecked();
  await repeat.check();
  const started = page.waitForResponse(r => r.url().endsWith('/practice') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Start practice', exact: true }).click();
  expect((await started).request().postDataJSON()).toMatchObject({ leagues: ['nba'], topics: ['playoff-moments'], fromYear: 1991, throughYear: 2015, allowRepeats: true });
  await expect(page.getByText(/NBA · .*Question 1 of 5/)).toBeVisible();
});

test("a past quiz opens from the archive and leads back to today's", async ({ page }) => {
  await page.setViewportSize({width:390,height:844});
  await page.goto('/numbers-dont-lie');
  await expect(page.getByText(/Question 1 of 5$/)).toBeVisible();
  await page.getByRole('button',{name:'Past quizzes'}).click();
  const dialog = page.getByRole('dialog',{name:'Past quizzes'});
  await expect(dialog.getByRole('button',{name:/^Today/})).toBeVisible();
  // The second row is yesterday.
  const yesterday = dialog.getByRole('listitem').nth(1).getByRole('button');
  await expect(yesterday).toContainText('Not played');
  await yesterday.click();
  await expect(dialog).toBeHidden();
  // Only an earlier day's quiz offers the way back to today's.
  await expect(page.getByRole('button',{name:"Today's quiz"})).toBeVisible();
  await page.getByRole('radio').first().check();
  await page.getByRole('button',{name:'Lock in answer'}).click();
  await expect(page.locator('.feedback')).toBeVisible();
  await page.getByRole('button',{name:'Past quizzes'}).click();
  await expect(dialog.getByRole('listitem').nth(1)).toContainText('1 of 5 answered');
  await dialog.getByRole('button',{name:'Close'}).click();
  await page.getByRole('button',{name:"Today's quiz"}).click();
  await expect(page.getByText(/Question 1 of 5$/)).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
