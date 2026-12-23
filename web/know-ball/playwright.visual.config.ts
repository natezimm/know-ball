import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

/**
 * Screenshot comparisons of the pages whose look does not depend on the day's puzzle, at desktop, phone and
 * small-phone widths, in the day and night themes. Run by .github/workflows/visual.yml: every push to main saves
 * fresh baselines, and a pull request is compared against main's. Baselines are not committed, because a
 * screenshot from one machine never matches another's pixel for pixel.
 *
 *   npm run build && npx playwright test -c playwright.visual.config.ts --update-snapshots=all   # make baselines
 *   npx playwright test -c playwright.visual.config.ts                                           # compare
 */
export default defineConfig({
  ...base,
  testDir: 'visual',
  outputDir: 'test-results/visual',
  snapshotPathTemplate: 'visual/__screenshots__/{arg}{ext}',
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never', outputFolder: 'visual-report' }]] : 'list',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01, animations: 'disabled', caret: 'hide' } },
  // The report has before, after and diff images; a trace would only repeat them and fill Actions storage.
  use: { ...base.use, trace: 'off', screenshot: 'off' },
  projects: [
    {
      name: 'visual',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: process.env['E2E_CHROMIUM'] ? { executablePath: process.env['E2E_CHROMIUM'] } : {},
      },
    },
  ],
});
