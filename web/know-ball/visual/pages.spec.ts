import { expect, test } from '@playwright/test';

// Pages whose look is the same whatever the day's puzzle. The date, the countdown and anything drawn from the
// puzzle itself are masked, and help dialogs are marked as seen so they do not open.
const PAGES = [
  { name: 'home', path: '/' },
  { name: 'scouting-report', path: '/scouting-report' },
  { name: 'letter-jacket', path: '/letter-jacket' },
  { name: 'stats', path: '/stats' },
  { name: 'about', path: '/about' },
  { name: 'not-found', path: '/no-such-page' },
];
const SIZES = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'small', width: 320, height: 640 },
];
const SEEN = ['scouting-report', 'career-path', 'back-of-the-card', 'team-photo', 'pass-it-on', 'trophy-room', 'wrong-locker', 'draft-class', 'numbers-dont-lie', 'letter-jacket'];

for (const theme of ['light', 'dark'] as const) {
  for (const size of SIZES) {
    test.describe(`${theme} ${size.name}`, () => {
      test.use({ viewport: { width: size.width, height: size.height }, colorScheme: theme });
      for (const page of PAGES) {
        test(page.name, async ({ page: tab }) => {
          await tab.addInitScript((seen) => localStorage.setItem('knowball.helpSeen', JSON.stringify(seen)), SEEN);
          await tab.goto(page.path);
          await tab.waitForLoadState('networkidle');
          await tab.evaluate(() => document.fonts.ready);
          await expect(tab).toHaveScreenshot(`${page.name}-${size.name}-${theme}.png`, {
            fullPage: true,
            mask: [tab.locator('.kb-meta'), tab.locator('time[role="timer"]'), tab.locator('.today h2'), tab.locator('.rail h2')],
          });
        });
      }
    });
  }
}
