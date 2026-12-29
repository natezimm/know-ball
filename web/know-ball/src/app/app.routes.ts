import type { Routes } from '@angular/router';
import type { PageMetaData } from './core/page-meta';

const letterJacket = () => import('./games/letter-jacket/letter-jacket').then((m) => m.LetterJacket);
const scoutingReport = () => import('./games/scouting-report/scouting-report').then((m) => m.ScoutingReport);
const careerPath = () => import('./games/career-path/career-path').then((m) => m.CareerPath);
const backOfTheCard = () => import('./games/back-of-the-card/back-of-the-card').then((m) => m.BackOfTheCard);
const teamPhoto = () => import('./games/team-photo/team-photo').then((m) => m.TeamPhoto);
const passItOn = () => import('./games/pass-it-on/pass-it-on').then((m) => m.PassItOn);
const trophyRoom = () => import('./games/trophy-room/trophy-room').then((m) => m.TrophyRoom);
const wrongLocker = () => import('./games/wrong-locker/wrong-locker').then((m) => m.WrongLocker);
const draftClass = () => import('./games/draft-class/draft-class').then((m) => m.DraftClass);
const bothBenches = () => import('./games/both-benches/both-benches').then((m) => m.BothBenches);
const bornAndRaised = () => import('./games/born-and-raised/born-and-raised').then((m) => m.BornAndRaised);
const whoHadMore = () => import('./games/who-had-more/who-had-more').then((m) => m.WhoHadMore);
const homeField = () => import('./games/home-field/home-field').then((m) => m.HomeField);

// A game's bare address is today's puzzle; "/puzzle/:puzzleId" is one from the archive or a practice round.
// Search engines index each game's bare address and skip archive puzzles and the design lab (core/page-meta.ts).
const archive: PageMetaData = { noindex: true };

export const routes: Routes = [
  {
    path: 'numbers-dont-lie',
    title: "Numbers Don't Lie — Know Ball",
    data: {
      description: "Numbers Don't Lie: five questions about sports records, nicknames, famous numbers and history. Choose your leagues in practice.",
    } satisfies PageMetaData,
    loadComponent: () => import('./games/numbers-dont-lie/numbers-dont-lie').then(m => m.NumbersDontLie),
  },
  {
    path: '',
    title: 'Know Ball — Daily Sports Trivia',
    loadComponent: () => import('./pages/home/home').then((m) => m.Home),
  },
  {
    // Each player's own record, so there is nothing here for search engines.
    path: 'stats',
    title: 'Your Stats — Know Ball',
    data: { noindex: true } satisfies PageMetaData,
    loadComponent: () => import('./pages/stats/stats').then((m) => m.Stats),
  },
  {
    path: 'letter-jacket',
    title: 'Letter Jacket — Know Ball',
    data: { description: 'Letter Jacket: six guesses to find the daily sports word of 4, 5 or 6 letters. A new word every day, and practice whenever you like.' } satisfies PageMetaData,
    loadComponent: letterJacket,
  },
  // Random practice words, as often as you like; the daily above is the page to index.
  { path: 'letter-jacket/practice', title: 'Letter Jacket Practice — Know Ball', data: { ...archive, mode: 'practice' }, loadComponent: letterJacket },
  { path: 'letter-jacket/puzzle/:puzzleId', title: 'Letter Jacket — Know Ball', data: archive, loadComponent: letterJacket },
  {
    path: 'scouting-report',
    title: 'Scouting Report — Know Ball',
    data: {
      description: 'Scouting Report: guess the player in 8 tries with team, position, height, age and number clues. A new puzzle every day.',
    } satisfies PageMetaData,
    loadComponent: scoutingReport,
  },
  {
    path: 'scouting-report/nfl',
    title: 'Scouting Report NFL — Know Ball',
    data: {
      league: 'nfl',
      description: 'Scouting Report NFL: guess the NFL player in 8 tries with team, position, height, age and number clues. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: scoutingReport,
  },
  {
    path: 'scouting-report/mlb',
    title: 'Scouting Report MLB — Know Ball',
    data: {
      league: 'mlb',
      description: 'Scouting Report MLB: guess the MLB player in 8 tries with team, league, position, height, age and number clues. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: scoutingReport,
  },
  {
    path: 'scouting-report/nhl',
    title: 'Scouting Report NHL — Know Ball',
    data: {
      league: 'nhl',
      description: 'Scouting Report NHL: guess the NHL player in 8 tries with team, position, height, age and number clues. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: scoutingReport,
  },
  { path: 'scouting-report/puzzle/:puzzleId', title: 'Scouting Report — Know Ball', data: archive, loadComponent: scoutingReport },
  {
    path: 'career-path',
    title: 'Career Path — Know Ball',
    data: {
      description: 'Career Path: every team they played for, in order. Who is it? A new puzzle every day.',
    } satisfies PageMetaData,
    loadComponent: careerPath,
  },
  {
    path: 'career-path/nfl',
    title: 'Career Path NFL — Know Ball',
    data: {
      league: 'nfl',
      description: 'Career Path NFL: every team an NFL player suited up for, in order. Who is it? A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: careerPath,
  },
  {
    path: 'career-path/mlb',
    title: 'Career Path MLB — Know Ball',
    data: {
      league: 'mlb',
      description: 'Career Path MLB: every team an MLB player suited up for, in order. Who is it? A new puzzle every day.',
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: careerPath,
  },
  {
    path: 'career-path/nhl',
    title: 'Career Path NHL — Know Ball',
    data: {
      league: 'nhl',
      description: 'Career Path NHL: every team an NHL player suited up for, in order. Who is it? A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: careerPath,
  },
  { path: 'career-path/puzzle/:puzzleId', title: 'Career Path — Know Ball', data: archive, loadComponent: careerPath },
  {
    path: 'back-of-the-card',
    title: 'Back of the Card — Know Ball',
    data: {
      description: "Back of the Card: every season's stats from a player's card, name blacked out. Who is it? A new puzzle every day.",
    } satisfies PageMetaData,
    loadComponent: backOfTheCard,
  },
  {
    path: 'back-of-the-card/nfl',
    title: 'Back of the Card NFL — Know Ball',
    data: {
      league: 'nfl',
      description: "Back of the Card NFL: every season's totals from an NFL player's card, name blacked out. Who is it? A new puzzle every day.",
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: backOfTheCard,
  },
  {
    path: 'back-of-the-card/mlb',
    title: 'Back of the Card MLB — Know Ball',
    data: {
      league: 'mlb',
      description: "Back of the Card MLB: every season's totals from a big leaguer's card, name blacked out. Who is it? A new puzzle every day.",
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: backOfTheCard,
  },
  {
    path: 'back-of-the-card/nhl',
    title: 'Back of the Card NHL — Know Ball',
    data: {
      league: 'nhl',
      description: "Back of the Card NHL: every season's totals from an NHL player's card, name blacked out. Who is it? A new puzzle every day.",
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: backOfTheCard,
  },
  { path: 'back-of-the-card/puzzle/:puzzleId', title: 'Back of the Card — Know Ball', data: archive, loadComponent: backOfTheCard },
  {
    path: 'team-photo',
    title: 'Team Photo — Know Ball',
    data: {
      description: 'Team Photo: a blank team photo of an NBA Finals team. Name the starting five before your fourth miss. A new puzzle every day.',
    } satisfies PageMetaData,
    loadComponent: teamPhoto,
  },
  {
    path: 'team-photo/nfl',
    title: 'Team Photo NFL — Know Ball',
    data: {
      league: 'nfl',
      description: "Team Photo NFL: a blank team photo of a Super Bowl team. Name the quarterback, running back, receivers and tight end before your fourth miss. A new puzzle every day.",
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: teamPhoto,
  },
  {
    path: 'team-photo/mlb',
    title: 'Team Photo MLB — Know Ball',
    data: {
      league: 'mlb',
      description: "Team Photo MLB: a blank team photo of a World Series team. Name the eight fielders and the ace before your fourth miss. A new puzzle every day.",
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: teamPhoto,
  },
  {
    path: 'team-photo/nhl',
    title: 'Team Photo NHL — Know Ball',
    data: {
      league: 'nhl',
      description: "Team Photo NHL: a blank team photo of a Stanley Cup Final team. Name its starting six before your fourth miss. A new puzzle every day.",
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: teamPhoto,
  },
  { path: 'team-photo/puzzle/:puzzleId', title: 'Team Photo — Know Ball', data: archive, loadComponent: teamPhoto },
  {
    path: 'pass-it-on',
    title: 'Pass It On — Know Ball',
    data: {
      description: 'Pass It On: get from one NBA player to another by naming teammates, one link at a time. A new puzzle every day.',
    } satisfies PageMetaData,
    loadComponent: passItOn,
  },
  {
    path: 'pass-it-on/nfl',
    title: 'Pass It On NFL — Know Ball',
    data: {
      league: 'nfl',
      description: 'Pass It On NFL: get from one NFL player to another by naming teammates, one link at a time. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: passItOn,
  },
  {
    path: 'pass-it-on/mlb',
    title: 'Pass It On MLB — Know Ball',
    data: {
      league: 'mlb',
      description: 'Pass It On MLB: get from one MLB player to another by naming teammates, one link at a time. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: passItOn,
  },
  {
    path: 'pass-it-on/nhl',
    title: 'Pass It On NHL — Know Ball',
    data: {
      league: 'nhl',
      description: 'Pass It On NHL: get from one NHL player to another by naming teammates, one link at a time. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: passItOn,
  },
  { path: 'pass-it-on/puzzle/:puzzleId', title: 'Pass It On — Know Ball', data: archive, loadComponent: passItOn },
  {
    path: 'trophy-room',
    title: 'Trophy Room — Know Ball',
    data: {
      description: "Trophy Room: one NBA season's trophy shelf, from MVP to Sixth Man. Name every winner before your fourth miss. A new puzzle every day.",
    } satisfies PageMetaData,
    loadComponent: trophyRoom,
  },
  {
    path: 'trophy-room/nfl',
    title: 'Trophy Room NFL — Know Ball',
    data: {
      league: 'nfl',
      description: "Trophy Room NFL: one NFL season's AP awards, from MVP to Comeback Player. Name every winner before your fourth miss. A new puzzle every day.",
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: trophyRoom,
  },
  {
    path: 'trophy-room/mlb',
    title: 'Trophy Room MLB — Know Ball',
    data: {
      league: 'mlb',
      description: "Trophy Room MLB: one MLB season's MVPs, Cy Youngs and Rookies of the Year. Name every winner before your fourth miss. A new puzzle every day.",
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: trophyRoom,
  },
  {
    path: 'trophy-room/nhl',
    title: 'Trophy Room NHL — Know Ball',
    data: {
      league: 'nhl',
      description: "Trophy Room NHL: one NHL season's trophies, from the Hart to the Conn Smythe. Name every winner before your fourth miss. A new puzzle every day.",
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: trophyRoom,
  },
  { path: 'trophy-room/puzzle/:puzzleId', title: 'Trophy Room — Know Ball', data: archive, loadComponent: trophyRoom },
  {
    path: 'wrong-locker',
    title: 'Wrong Locker — Know Ball',
    data: {
      description: 'Wrong Locker: four NBA players to a locker room and one does not belong. Find him in five rooms before your third miss. A new puzzle every day.',
    } satisfies PageMetaData,
    loadComponent: wrongLocker,
  },
  {
    path: 'wrong-locker/nfl',
    title: 'Wrong Locker NFL — Know Ball',
    data: {
      league: 'nfl',
      description: 'Wrong Locker NFL: four NFL players to a locker room and one does not belong. Find him in five rooms before your third miss. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: wrongLocker,
  },
  {
    path: 'wrong-locker/mlb',
    title: 'Wrong Locker MLB — Know Ball',
    data: {
      league: 'mlb',
      description: 'Wrong Locker MLB: four MLB players to a locker room and one does not belong. Find him in five rooms before your third miss. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: wrongLocker,
  },
  {
    path: 'wrong-locker/nhl',
    title: 'Wrong Locker NHL — Know Ball',
    data: {
      league: 'nhl',
      description: 'Wrong Locker NHL: four NHL players to a locker room and one does not belong. Find him in five rooms before your third miss. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: wrongLocker,
  },
  { path: 'wrong-locker/puzzle/:puzzleId', title: 'Wrong Locker — Know Ball', data: archive, loadComponent: wrongLocker },
  {
    path: 'draft-class',
    title: 'Draft Class — Know Ball',
    data: {
      description: 'Draft Class: five players from one NBA draft class. Put them back in the order they were picked, in three tries. A new puzzle every day.',
    } satisfies PageMetaData,
    loadComponent: draftClass,
  },
  {
    path: 'draft-class/nfl',
    title: 'Draft Class NFL — Know Ball',
    data: {
      league: 'nfl',
      description: 'Draft Class NFL: five players from one NFL draft class. Put them back in the order they were picked, in three tries. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: draftClass,
  },
  {
    path: 'draft-class/mlb',
    title: 'Draft Class MLB — Know Ball',
    data: {
      league: 'mlb',
      description: 'Draft Class MLB: five players from one MLB draft class. Put them back in the order they were picked, in three tries. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: draftClass,
  },
  {
    path: 'draft-class/nhl',
    title: 'Draft Class NHL — Know Ball',
    data: {
      league: 'nhl',
      description: 'Draft Class NHL: five players from one NHL draft class. Put them back in the order they were picked, in three tries. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: draftClass,
  },
  { path: 'draft-class/puzzle/:puzzleId', title: 'Draft Class — Know Ball', data: archive, loadComponent: draftClass },
  {
    path: 'born-and-raised',
    title: 'Born and Raised — Know Ball',
    data: {
      description: 'Born and Raised: five NBA players, one map. Tap the state each one was born in. A new puzzle every day.',
    } satisfies PageMetaData,
    loadComponent: bornAndRaised,
  },
  {
    path: 'born-and-raised/nfl',
    title: 'Born and Raised NFL — Know Ball',
    data: {
      league: 'nfl',
      description: 'Born and Raised NFL: five NFL players, one map. Tap the state each one was born in. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: bornAndRaised,
  },
  {
    path: 'born-and-raised/mlb',
    title: 'Born and Raised MLB — Know Ball',
    data: {
      league: 'mlb',
      description: 'Born and Raised MLB: five MLB players, one map. Tap the state each one was born in. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: bornAndRaised,
  },
  {
    path: 'born-and-raised/nhl',
    title: 'Born and Raised NHL — Know Ball',
    data: {
      league: 'nhl',
      description: 'Born and Raised NHL: five NHL players, one map of Canada and the US. Tap the province or state each one was born in. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: bornAndRaised,
  },
  { path: 'born-and-raised/puzzle/:puzzleId', title: 'Born and Raised — Know Ball', data: archive, loadComponent: bornAndRaised },
  {
    path: 'who-had-more',
    title: 'Who Had More — Know Ball',
    data: {
      description: 'Who Had More: two NBA players, one stat. Tap the one who had more, ten out of ten if you can. A new puzzle every day.',
    } satisfies PageMetaData,
    loadComponent: whoHadMore,
  },
  {
    path: 'who-had-more/nfl',
    title: 'Who Had More NFL — Know Ball',
    data: {
      league: 'nfl',
      description: 'Who Had More NFL: two NFL players, one stat. Tap the one who had more, ten out of ten if you can. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: whoHadMore,
  },
  {
    path: 'who-had-more/mlb',
    title: 'Who Had More MLB — Know Ball',
    data: {
      league: 'mlb',
      description: 'Who Had More MLB: two MLB players, one stat. Tap the one who had more, ten out of ten if you can. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: whoHadMore,
  },
  {
    path: 'who-had-more/nhl',
    title: 'Who Had More NHL — Know Ball',
    data: {
      league: 'nhl',
      description: 'Who Had More NHL: two NHL players, one stat. Tap the one who had more, ten out of ten if you can. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: whoHadMore,
  },
  { path: 'who-had-more/puzzle/:puzzleId', title: 'Who Had More — Know Ball', data: archive, loadComponent: whoHadMore },
  {
    path: 'home-field',
    title: 'Home Field — Know Ball',
    data: {
      description: 'Home Field: five NBA arenas, one map. Drop a pin where each one stands. A new puzzle every day.',
    } satisfies PageMetaData,
    loadComponent: homeField,
  },
  {
    path: 'home-field/nfl',
    title: 'Home Field NFL — Know Ball',
    data: {
      league: 'nfl',
      description: 'Home Field NFL: five NFL stadiums, one map. Drop a pin where each one stands. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: homeField,
  },
  {
    path: 'home-field/mlb',
    title: 'Home Field MLB — Know Ball',
    data: {
      league: 'mlb',
      description: 'Home Field MLB: five MLB ballparks, one map. Drop a pin where each one stands. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: homeField,
  },
  {
    path: 'home-field/nhl',
    title: 'Home Field NHL — Know Ball',
    data: {
      league: 'nhl',
      description: 'Home Field NHL: five NHL arenas, one map. Drop a pin where each one stands. A new puzzle every day.',
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: homeField,
  },
  { path: 'home-field/puzzle/:puzzleId', title: 'Home Field — Know Ball', data: archive, loadComponent: homeField },
  {
    path: 'both-benches',
    title: 'Both Benches — Know Ball',
    data: {
      description: 'Both Benches: three NBA teams across, three down. Fill each square with a player who played for both. A new grid every day.',
    } satisfies PageMetaData,
    loadComponent: bothBenches,
  },
  {
    path: 'both-benches/nfl',
    title: 'Both Benches NFL — Know Ball',
    data: {
      league: 'nfl',
      description: 'Both Benches NFL: three NFL teams across, three down. Fill each square with a player who played for both. A new grid every day.',
    } satisfies PageMetaData & { league: 'nfl' },
    loadComponent: bothBenches,
  },
  {
    path: 'both-benches/mlb',
    title: 'Both Benches MLB — Know Ball',
    data: {
      league: 'mlb',
      description: 'Both Benches MLB: three MLB teams across, three down. Fill each square with a player who played for both. A new grid every day.',
    } satisfies PageMetaData & { league: 'mlb' },
    loadComponent: bothBenches,
  },
  {
    path: 'both-benches/nhl',
    title: 'Both Benches NHL — Know Ball',
    data: {
      league: 'nhl',
      description: 'Both Benches NHL: three NHL teams across, three down. Fill each square with a player who played for both. A new grid every day.',
    } satisfies PageMetaData & { league: 'nhl' },
    loadComponent: bothBenches,
  },
  { path: 'both-benches/puzzle/:puzzleId', title: 'Both Benches — Know Ball', data: archive, loadComponent: bothBenches },
  {
    path: 'mockups',
    title: 'Mockups — Know Ball',
    data: { noindex: true } satisfies PageMetaData,
    loadChildren: () => import('./mockups/mockups.routes').then((m) => m.MOCKUP_ROUTES),
  },
  {
    path: 'about',
    title: 'About — Know Ball',
    data: {
      description: 'About Know Ball: how the daily sports trivia games work, what the site keeps about you (no accounts, no ads, no trackers) and where the data comes from.',
    } satisfies PageMetaData,
    loadComponent: () => import('./pages/about/about').then((m) => m.About),
  },
  // Old bookmarks for the retired photo game and admin page go home rather than to the 404 page.
  { path: 'whos-that', redirectTo: '/' },
  { path: 'whos-that/puzzle/:puzzleId', redirectTo: '/' },
  { path: 'admin', redirectTo: '/' },
  // Anything else is a page that does not exist; the server sends it with a 404 status too.
  { path: '**', title: 'Page not found — Know Ball', data: { noindex: true } satisfies PageMetaData, loadComponent: () => import('./pages/not-found/not-found').then((m) => m.NotFound) },
];
