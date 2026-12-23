import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';

export type GameSlug = 'letter-jacket' | 'scouting-report' | 'career-path' | 'back-of-the-card' | 'team-photo' | 'pass-it-on' | 'trophy-room' | 'wrong-locker' | 'draft-class' | 'born-and-raised' | 'who-had-more' | 'home-field' | 'both-benches';
/** The dailies scored in points rather than guesses: every finished day has a score, out of the game's maxGuesses. */
export const POINT_GAMES: ReadonlySet<string> = new Set<GameSlug>(['born-and-raised', 'who-had-more', 'home-field', 'both-benches']);
/** The dailies with several answers, which count misses rather than guesses, and what a clean sweep is called in each. */
export const MISS_GAME_SWEEPS: Readonly<Record<string, string>> = { 'team-photo': 'Full photo', 'pass-it-on': 'Chain complete', 'trophy-room': 'Full shelf', 'wrong-locker': 'All five found' };
export const MISS_GAMES: ReadonlySet<string> = new Set(Object.keys(MISS_GAME_SWEEPS));
/** The leagues a game can have an edition in. NBA is every game's first; the player games also have an NFL one, and some MLB and NHL ones. */
export type League = 'nba' | 'nfl' | 'mlb' | 'nhl';
export const LEAGUE_NAMES: Record<League, string> = { nba: 'NBA', nfl: 'NFL', mlb: 'MLB', nhl: 'NHL' };
/** The editions after the NBA, in the order the switch and the home page show them. */
export const OTHER_LEAGUES: League[] = ['nfl', 'mlb', 'nhl'];
export type PlayStatus = 'playing' | 'won' | 'lost';
/** As shown in lists: a puzzle not yet started is "new". */
export type ResultStatus = PlayStatus | 'new';

export interface GuessRecord<TFeedback = unknown> {
  playerId: number;
  name: string;
  headshotUrl: string | null;
  correct: boolean;
  feedback: TFeedback | null;
  /** Only sent as false, for a wrong guess that does not count as a miss (a bench player in Team Photo). */
  miss?: boolean;
  /** The code guessed in a points game: a state's postal code in Born and Raised, the side picked ("A" or "B") in Who Had More, a pin's "lat,lon" in Home Field, the square ("0" to "8") in Both Benches; absent in the player games. */
  place?: string;
  /** The id the guess was sent with, so a client can tell whether a retried guess was saved. */
  requestId?: string | null;
}

/** Whether a guess used up one of the misses: a wrong guess, unless the game says otherwise. */
export function isMiss(guess: GuessRecord): boolean {
  return guess.miss ?? !guess.correct;
}

/** A guess spent on a hint rather than a name: it names no one, and its feedback holds what the hint opened. */
export function isHint(guess: GuessRecord): boolean {
  const feedback = guess.feedback as { hint?: unknown } | null;
  return guess.playerId === 0 && !!feedback && feedback.hint !== undefined;
}

/** A puzzle with this player's progress. `answer` stays null until the game is over. */
export interface GameState<TPayload = unknown, TClues = unknown, TFeedback = unknown, TAnswer = PuzzleAnswer> {
  game: GameSlug;
  league: League;
  puzzleId: number;
  number: number | null;
  /** ISO date; null for practice rounds. */
  date: string | null;
  practice: boolean;
  maxGuesses: number;
  status: PlayStatus;
  payload: TPayload;
  clues: TClues | null;
  guesses: GuessRecord<TFeedback>[];
  answer: TAnswer | null;
  /** When tomorrow's puzzle goes live; only sent with today's puzzle. */
  nextPuzzleAt: string | null;
  /** True when the round ended because the player chose to see the answer. */
  gaveUp?: boolean;
}

/** Both Benches: what everyone else named, square by square, and this player's deep cuts score (out of 900). `plays` leaves out their own grid. */
export interface GridCrowd {
  plays: number;
  deepCuts: number;
  squares: { square: number; filled: number; mine: CrowdPick | null; percent: number; popular: CrowdPick[] }[];
}

/** A name in a Both Benches square and how many other finished grids named it there. */
export interface CrowdPick {
  playerId: number;
  name: string;
  headshotUrl: string | null;
  count: number;
}

export interface PuzzleAnswer {
  playerId: number;
  name: string;
  headshotUrl?: string | null;
}

export interface ArchiveEntry {
  puzzleId: number;
  number: number | null;
  date: string;
  status: ResultStatus;
  guesses: number;
}

export interface GameStats {
  game: GameSlug;
  league: League;
  name: string;
  maxGuesses: number;
  played: number;
  wins: number;
  currentStreak: number;
  bestStreak: number;
  /** Wins by number of guesses; index 0 is a first-guess win. */
  distribution: number[];
  /** Born and Raised, Who Had More and Both Benches: points over every finished daily, losses too; null for the other games. */
  totalPoints?: number | null;
}

/** One finished daily, for the recent results on the stats page. `guesses` counts misses in Team Photo and points in Born and Raised, Who Had More and Both Benches. */
export interface HistoryEntry {
  game: GameSlug;
  league: League;
  name: string;
  puzzleId: number;
  number: number | null;
  date: string;
  status: 'won' | 'lost';
  guesses: number;
  maxGuesses: number;
}

/** The daily quiz's record for this browser. Practice rounds never count. */
export interface NumbersStats {
  played: number;
  /** Rounds with all five right. */
  perfect: number;
  /** Right answers over every finished round. */
  correct: number;
  currentStreak: number;
  bestStreak: number;
  /** Finished rounds by score: index 0 is none right, index 5 all five. */
  distribution: number[];
  /** The latest finished rounds, newest first. */
  recent: { date: string; correct: number }[];
}

export interface TodayEntry {
  game: GameSlug;
  league: League;
  name: string;
  available: boolean;
  number: number | null;
  status: ResultStatus;
  guesses: number;
  maxGuesses: number;
}

@Injectable({ providedIn: 'root' })
export class GameApi {
  private readonly http = inject(HttpClient);

  daily(game: GameSlug, league: League = 'nba'): Observable<GameState> {
    return this.http.get<GameState>(`/api/${game}/daily${leagueQuery(league)}`);
  }

  puzzle(game: GameSlug, puzzleId: number): Observable<GameState> {
    return this.http.get<GameState>(`/api/${game}/puzzles/${puzzleId}`);
  }

  guess(game: GameSlug, puzzleId: number, playerId: number, requestId?: string): Observable<GameState> {
    return this.http.post<GameState>(`/api/${game}/${puzzleId}/guess`, { playerId, requestId });
  }

  /** A map game: a state by postal code in Born and Raised ("IL"), a pin as latitude,longitude in Home Field ("40.81,-74.07"). */
  guessPlace(game: GameSlug, puzzleId: number, place: string, requestId?: string): Observable<GameState> {
    return this.http.post<GameState>(`/api/${game}/${puzzleId}/guess`, { place, requestId });
  }

  /** Who Had More: a side of the matchup, "A" for the left player or "B" for the right. */
  guessPick(game: GameSlug, puzzleId: number, pick: string, requestId?: string): Observable<GameState> {
    return this.http.post<GameState>(`/api/${game}/${puzzleId}/guess`, { pick, requestId });
  }

  /** Both Benches: a player for one square of the grid, numbered 0 to 8 across the rows. */
  guessSquare(game: GameSlug, puzzleId: number, square: number, playerId: number, requestId?: string): Observable<GameState> {
    return this.http.post<GameState>(`/api/${game}/${puzzleId}/guess`, { square, playerId, requestId });
  }

  /** Both Benches: what every finished grid named, once this player has finished it. */
  bothBenchesCrowd(puzzleId: number): Observable<GridCrowd> {
    return this.http.get<GridCrowd>(`/api/both-benches/${puzzleId}/crowd`);
  }

  /** A try at the whole order, in a game played by ordering its players (Draft Class). */
  order(game: GameSlug, puzzleId: number, order: number[], requestId?: string): Observable<GameState> {
    return this.http.post<GameState>(`/api/${game}/${puzzleId}/order`, { order, requestId });
  }

  /** Letter Jacket: a typed word. One that is not a real word, or is the wrong length, is turned away with a 400 and saves nothing. */
  guessWord(game: GameSlug, puzzleId: number, word: string, requestId?: string): Observable<GameState> {
    return this.http.post<GameState>(`/api/${game}/${puzzleId}/guess`, { word, requestId });
  }

  /** Letter Jacket: opens the category or letter hint. Free: it never uses a guess, and asking again returns the same one. */
  wordHint(game: GameSlug, puzzleId: number, type: 'category' | 'letter', requestId?: string): Observable<GameState> {
    return this.http.post<GameState>(`/api/${game}/${puzzleId}/hint`, { type, requestId });
  }

  /** Spends one guess (one miss in a game that limits misses) on a hint. */
  hint(game: GameSlug, puzzleId: number, requestId?: string): Observable<GameState> {
    return this.http.post<GameState>(`/api/${game}/${puzzleId}/hint`, { requestId });
  }

  /** Ends the round as a loss and brings back the answer. */
  giveUp(game: GameSlug, puzzleId: number): Observable<GameState> {
    return this.http.post<GameState>(`/api/${game}/${puzzleId}/give-up`, null);
  }

  practice(game: GameSlug, league: League = 'nba'): Observable<GameState> {
    return this.http.post<GameState>(`/api/${game}/practice${leagueQuery(league)}`, null);
  }

  archive(game: GameSlug, league: League = 'nba'): Observable<ArchiveEntry[]> {
    return this.http.get<ArchiveEntry[]>(`/api/${game}/archive${leagueQuery(league)}`);
  }

  stats(): Observable<GameStats[]> {
    return this.http.get<GameStats[]>('/api/me/stats');
  }

  history(): Observable<HistoryEntry[]> {
    return this.http.get<HistoryEntry[]>('/api/me/history');
  }

  /** Read-only: unlike the quiz's daily address, this never starts today's round. */
  numbersStats(): Observable<NumbersStats> {
    return this.http.get<NumbersStats>('/api/numbers-dont-lie/stats');
  }

  today(): Observable<TodayEntry[]> {
    return this.http.get<TodayEntry[]>('/api/me/today');
  }

  /** The slugs of the games switched off for now; usually none. */
  paused(): Observable<string[]> {
    return this.http.get<string[]>('/api/games/paused');
  }
}

/** NBA is the default edition, so its addresses carry no league. */
function leagueQuery(league: League): string {
  return league === 'nba' ? '' : `?league=${league}`;
}

/** The address of a game's daily in a league: "/career-path" or "/career-path/nfl". */
export function dailyLink(game: GameSlug, league: League | undefined): string[] {
  return league && league !== 'nba' ? ['/', game, league] : ['/', game];
}
