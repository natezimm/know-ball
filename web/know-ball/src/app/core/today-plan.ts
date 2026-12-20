import { GameSlug, LEAGUE_NAMES, MISS_GAMES, MISS_GAME_SWEEPS, League, OTHER_LEAGUES, TodayEntry } from './game-api';
import { GAMES } from './games';
import { NumbersToday } from './numbers-today';

/** Where a player stands in one of today's puzzles, as a home card or the side rail shows it. */
export interface PuzzleStatus {
  label: string;
  open: boolean;
  done?: boolean;
  missed?: boolean;
  /** Started and not finished. */
  playing?: boolean;
  foil?: 'gold' | 'holo';
}

/**
 * What a card says under its blurb, and whether it can be opened. A daily solved today turns foil, in gold when it
 * took one guess, so the cards you have won today look like the ones worth keeping.
 */
export function cardStatus(
  card: { daily?: GameSlug; play?: string; limitsMisses?: boolean; scoresPoints?: boolean }, today: TodayEntry | undefined, loaded: boolean | null,
): PuzzleStatus {
  if (!card.daily) return { label: card.play ?? 'Play anytime', open: true };
  if (loaded === null) return { label: 'Checking today…', open: false };
  if (!today) return loaded ? { label: 'Coming soon', open: false } : { label: 'Play today', open: true };
  if (!today.available) return { label: 'No puzzle today', open: false };

  // A points game (Born and Raised, Who Had More) always ends with a score: foil for a win, gold for a perfect one.
  if (card.scoresPoints) {
    switch (today.status) {
      case 'won':
      case 'lost':
        return {
          label: `Scored ${today.guesses} of ${today.maxGuesses}`, open: true, done: true,
          foil: today.status !== 'won' ? undefined : today.guesses === today.maxGuesses ? 'gold' : 'holo',
        };
      case 'playing':
        return { label: `Carry on · ${today.guesses} points`, open: true, playing: true };
    }
  }

  if (card.limitsMisses) {
    switch (today.status) {
      case 'won':
        return { label: (card.daily && MISS_GAME_SWEEPS[card.daily]) || 'Full photo', open: true, done: true, foil: today.guesses === 0 ? 'gold' : 'holo' };
      case 'playing':
        return { label: `Carry on · ${today.guesses} of ${today.maxGuesses} misses`, open: true, playing: true };
    }
  }

  switch (today.status) {
    case 'won':
      return { label: today.guesses === 1 ? 'Solved in 1 guess' : `Solved in ${today.guesses}`, open: true, done: true, foil: today.guesses === 1 ? 'gold' : 'holo' };
    case 'lost':
      return { label: 'Missed', open: true, done: true, missed: true };
    case 'playing':
      return { label: `Carry on · ${today.guesses} of ${today.maxGuesses}`, open: true, playing: true };
    default:
      return { label: `Play No. ${today.number}`, open: true };
  }
}

/** The quiz card: today's score once finished, in foil for three or more right and gold for all five. */
export function quizStatus(play: string, today: NumbersToday | null): PuzzleStatus {
  if (!today) return { label: play, open: true };
  if (today.complete) {
    return { label: `Scored ${today.correct} of 5`, open: true, done: true, foil: today.correct === 5 ? 'gold' : today.correct >= 3 ? 'holo' : undefined };
  }
  return today.answered ? { label: `Carry on · ${today.answered} of 5`, open: true, playing: true } : { label: play, open: true };
}

/** One of today's puzzles: a daily game in one league, or the quiz. */
export interface TodayItem {
  /** "career-path/nfl", or the game's slug for its NBA edition and the quiz. */
  key: string;
  /** "Career Path NFL"; the league is left off a game that has only one edition today. */
  title: string;
  game: string;
  league?: League;
  link: string;
  status: PuzzleStatus;
}

export interface TodayPlan {
  items: TodayItem[];
  played: number;
  total: number;
  /** The puzzle to suggest next: one already started, else the first not played, in the site's order. */
  next: TodayItem | null;
}

/** The dailies scored in points, whose today entry reports points. */
export const POINT_DAILIES: ReadonlySet<GameSlug> = new Set<GameSlug>(['born-and-raised', 'who-had-more']);

const DAILY: GameSlug[] = ['scouting-report', 'career-path', 'back-of-the-card', 'team-photo', 'pass-it-on', 'trophy-room', 'wrong-locker', 'draft-class', 'born-and-raised', 'who-had-more'];

/** Every puzzle a player can play today and how far they are through them. Letter Jacket has no daily, so it is not here. */
export function todayPlan(entries: TodayEntry[], quiz: NumbersToday | null, paused: readonly string[] = []): TodayPlan {
  const items: TodayItem[] = [];
  for (const game of GAMES) {
    if (paused.includes(game.slug)) continue;
    if (game.slug === 'numbers-dont-lie') {
      items.push({ key: game.slug, title: game.name, game: game.slug, link: `/${game.slug}`, status: quizStatus("Play today's quiz", quiz) });
      continue;
    }
    const daily = DAILY.find((d) => d === game.slug);
    if (!daily) continue;
    const editions = (['nba', ...OTHER_LEAGUES] as League[])
      .map((league) => ({ league, entry: entries.find((e) => e.game === daily && (e.league ?? 'nba') === league) }))
      .filter((e) => e.entry?.available);
    for (const { league, entry } of editions) {
      items.push({
        key: league === 'nba' ? game.slug : `${game.slug}/${league}`,
        title: editions.length > 1 ? `${game.name} ${LEAGUE_NAMES[league]}` : game.name,
        game: game.slug,
        league,
        link: league === 'nba' ? `/${game.slug}` : `/${game.slug}/${league}`,
        status: cardStatus({ daily, limitsMisses: MISS_GAMES.has(daily), scoresPoints: POINT_DAILIES.has(daily) }, entry, true),
      });
    }
  }
  const played = items.filter((i) => i.status.done).length;
  const next = items.find((i) => i.status.playing) ?? items.find((i) => i.status.open && !i.status.done) ?? null;
  return { items, played, total: items.length, next };
}
