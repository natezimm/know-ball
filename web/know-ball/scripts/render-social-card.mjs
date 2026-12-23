// Rebuild the committed Open Graph images with the site's bundled fonts: the site's card and one per game.
// Run from web/know-ball: npm run social-card (install Playwright Chromium first).
import { chromium } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const font = async (packageName, file) => (await readFile(new URL(`../node_modules/@fontsource/${packageName}/files/${file}`, import.meta.url))).toString('base64');
const [display, script, body] = await Promise.all([
  font('alfa-slab-one', 'alfa-slab-one-latin-400-normal.woff2'),
  font('yellowtail', 'yellowtail-latin-400-normal.woff2'),
  font('rokkitt', 'rokkitt-latin-700-normal.woff2'),
]);
// The games in the site's order, each with its card trim and the line its share card carries.
// Keep in step with src/app/core/games.ts and the share text in src/KnowBall.Api/Endpoints/SiteShell.cs.
const GAMES = [
  { slug: 'letter-jacket', name: 'Letter Jacket', trim: '#b92d22', line: 'Six guesses to find a sports word of 4, 5 or 6 letters.', leagues: 'Play anytime' },
  { slug: 'scouting-report', name: 'Scouting Report', trim: '#1f6f6b', line: 'Guess the player in 8 tries from team, position, height, age and number clues.' },
  { slug: 'career-path', name: 'Career Path', trim: '#e0a526', line: 'Every team they played for, in order. Who is it?' },
  { slug: 'back-of-the-card', name: 'Back of the Card', trim: '#b8860b', line: "Every season's stats from a player's card, with the name blacked out." },
  { slug: 'team-photo', name: 'Team Photo', trim: '#b92d22', line: 'A blank photo of a champion. Name the starters before your fourth miss.' },
  { slug: 'pass-it-on', name: 'Pass It On', trim: '#1f6f6b', line: 'Get from one player to another by naming teammates.' },
  { slug: 'trophy-room', name: 'Trophy Room', trim: '#b8860b', line: "One season's trophy shelf. Name every award winner before your fourth miss." },
  { slug: 'wrong-locker', name: 'Wrong Locker', trim: '#e0a526', line: 'Four players to a locker room, and one does not belong. Find him in five rooms.', kicker: 'Daily · NBA · NFL' },
  { slug: 'draft-class', name: 'Draft Class', trim: '#1f6f6b', line: 'Five players from one draft class. Put them back in the order they were picked.', kicker: 'Daily · NBA · NFL' },
  { slug: 'born-and-raised', name: 'Born and Raised', trim: '#1f6f6b', line: 'Five players, one map. Tap the state each one was born in.', leagues: 'NBA · A new puzzle every day' },
  { slug: 'who-had-more', name: 'Who Had More', trim: '#b92d22', line: 'Two players, one stat. Tap the one who had more, ten times running.' },
  { slug: 'home-field', name: 'Home Field', trim: '#b92d22', line: 'Five arenas, stadiums and ballparks. Drop a pin where each one stands.' },
  { slug: 'both-benches', name: 'Both Benches', trim: '#b92d22', line: 'Three teams across, three down. Name a player who played for both.' },
  { slug: 'numbers-dont-lie', name: "Numbers Don't Lie", trim: '#1d2b53', line: 'Five questions about records, nicknames, famous numbers and history.', leagues: 'A new quiz every day' },
];
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen'];
const count = WORDS[GAMES.length] ?? String(GAMES.length);
const esc = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

const head = `<!doctype html><html lang="en"><meta charset="utf-8"><style>
    @font-face{font-family:Display;src:url(data:font/woff2;base64,${display})}
    @font-face{font-family:Script;src:url(data:font/woff2;base64,${script})}
    @font-face{font-family:Body;src:url(data:font/woff2;base64,${body})}
    *{box-sizing:border-box}body{margin:0;width:1200px;height:630px;color:#1d2b53;background:#f6ecd2 radial-gradient(#1d2b5312 1.2px,transparent 1.8px) 0 0/6px 6px;font-family:Body}
    header{height:100px;background:#1d2b53;color:#f6ecd2;border-bottom:8px solid #b92d22;padding:25px 52px;font:30px Display;letter-spacing:2px}
    header span{color:#e0a526;margin-right:14px}main{padding:38px 52px}.kicker{margin:0 0 12px;color:#b92d22;letter-spacing:5px;font-size:21px;text-transform:uppercase}
    h1{font:48px/1.18 Display;margin:0}h1 em{display:inline-block;font:86px/1.1 Script;color:#b92d22;text-shadow:2px 2px #f6ecd2,4px 4px #1d2b53;transform:rotate(-3deg);font-style:normal;margin-top:4px}
    .games{display:flex;flex-wrap:wrap;justify-content:center;gap:14px 12px;margin-top:24px}.games .game{flex:0 0 calc((100% - 48px) / 5)}.game{border:5px solid var(--trim);border-radius:7px;padding:17px 6px;background:#fbf5e2;box-shadow:inset 0 0 0 2px #f6ecd2,inset 0 0 0 4px #1d2b53;font:17px Display;text-align:center;white-space:nowrap}
    .url{margin:20px 0 0;font-size:19px;color:#4f587a;letter-spacing:1px}
    .card{position:absolute;inset:132px 52px 40px;border:12px solid var(--trim);border-radius:12px;background:#fbf5e2;box-shadow:inset 0 0 0 4px #f6ecd2,inset 0 0 0 8px #1d2b53,8px 12px 0 #1d2b5326;padding:44px 52px}
    .card .kicker{margin-bottom:6px}.card h1{font:400 112px/1.05 Script;color:#b92d22;text-shadow:3px 3px #f6ecd2,6px 6px #1d2b53;transform:rotate(-3deg);transform-origin:left center;margin:4px 0 22px;white-space:nowrap}
    .card p.line{font:30px/1.3 Body;margin:0;max-width:900px}.card .foot{position:absolute;left:52px;right:52px;bottom:30px;display:flex;justify-content:space-between;font-size:21px;color:#4f587a;letter-spacing:1px}
    .card .foot b{font:22px Display;color:#1d2b53;letter-spacing:3px}
  </style><header><span>★</span>KNOW BALL</header>`;

const pages = [
  {
    file: 'social-card.png',
    html: `${head}<main><p class="kicker">Daily sports trivia</p><h1>${count} ways to prove you<br><em>know ball.</em></h1><div class="games">${GAMES.map((g) => `<div class="game" style="--trim:${g.trim}">${esc(g.name)}</div>`).join('')}</div><p class="url">knowball.nathanzimmerman.com</p></main></html>`,
  },
  ...GAMES.map((g) => ({
    file: `social/${g.slug}.png`,
    html: `${head}<section class="card" style="--trim:${g.trim}"><p class="kicker">${g.kicker ?? (g.leagues ? 'Know Ball' : 'Daily · NBA · NFL · MLB · NHL')}</p><h1>${esc(g.name)}</h1><p class="line">${esc(g.line)}</p><div class="foot"><b>${esc(g.leagues ?? 'A new puzzle every day')}</b><span>knowball.nathanzimmerman.com</span></div></section></html>`,
  })),
];

const browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await mkdir(fileURLToPath(new URL('../public/social', import.meta.url)), { recursive: true });
  for (const { file, html } of pages) {
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: fileURLToPath(new URL(`../public/${file}`, import.meta.url)) });
  }
} finally {
  await browser.close();
}
