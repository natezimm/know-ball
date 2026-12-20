import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { LetterStatus, mergeKeyboardStatuses } from './scoring';
import { GuessResult, HintType, SavedGame, LetterJacketApi, LetterJacketRounds } from './letter-jacket-api';
import { DailyRound, LetterJacketDailyApi } from './letter-jacket-daily';
import { DEFAULT_WORD_LENGTH, WordLength, isWordLength, recordGame } from './letter-jacket-stats';
import { KEYS } from './saved-keys';

export const MAX_ATTEMPTS = 6;
/** Tiles flip one after another; these match the grid's CSS animation. */
export const FLIP_STAGGER_MS = 300;
export const FLIP_DURATION_MS = 500;

const LENGTH_KEY = KEYS.wordLength;
const ROUND_KEY = KEYS.round;

interface SavedRound {
  gameId: string;
  startedAt: number;
  finishedAt?: number;
  currentGuess: string;
  categoryHint: string | null;
  pendingGuess?: { word: string; id: string };
}

/** Today's word (or a past one from the archive), or a random practice word of the length chosen. */
export type RoundMode = 'daily' | 'practice';

export type GameStatus = 'loading' | 'playing' | 'validating' | 'revealing' | 'complete' | 'expired' | 'error';

export interface Attempt {
  word: string;
  score: LetterStatus[];
}

export interface LetterHint {
  /** 1-based. */
  position: number;
  letter: string;
}

export interface GameResult {
  won: boolean;
  answer: string;
  guesses: number;
  timeMs: number | null;
}

/**
 * One LetterJacket game at a time. The server holds the answer and scores each guess; this keeps
 * what the player sees: guesses so far, the row being typed, keyboard colours and hints. The daily
 * and the practice rounds play on the same board; only where the round lives differs.
 */
@Injectable()
export class LetterJacketGame {
  private readonly practiceApi = inject(LetterJacketApi);
  private readonly dailyApi = inject(LetterJacketDailyApi);
  /** The past daily on screen, by puzzle id; undefined for today's. */
  private dailyPuzzleId?: number;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private request?: Subscription;
  private hintRequest?: Subscription;
  private startedAt = 0;
  private finishedAt?: number;
  private pendingGuess?: { word: string; id: string };

  readonly mode = signal<RoundMode>('practice');
  /** The daily on screen: its number, date and when the next word arrives. Null in practice. */
  readonly daily = signal<DailyRound | null>(null);
  readonly wordLength = signal<WordLength>(readStoredLength());
  readonly gameId = signal('');
  readonly attempts = signal<Attempt[]>([]);
  readonly currentGuess = signal('');
  readonly letterStatuses = signal<Record<string, LetterStatus>>({});
  readonly status = signal<GameStatus>('loading');
  /** Short notice for the player; the page clears it after a few seconds. */
  readonly message = signal('');
  readonly result = signal<GameResult | null>(null);
  readonly categoryHint = signal<string | null>(null);
  readonly letterHint = signal<LetterHint | null>(null);
  readonly hintLoading = signal(false);
  readonly hintError = signal('');
  /** Goes up each time a word is turned away, so the page can shake the row. */
  readonly rejected = signal(0);
  /** Keys pressed while tiles were still turning over, applied once they finish. */
  private queued: string[] = [];

  /** A request or the tile reveal is in flight, so input is ignored. */
  readonly busy = computed(() => ['loading', 'validating', 'revealing'].includes(this.status()));
  /** Starting a new round with scored guesses still on this board counts as a loss. */
  readonly inProgress = computed(() => this.status() === 'playing' && this.attempts().length > 0);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancel());
  }

  private get rounds(): LetterJacketRounds {
    return this.mode() === 'daily' ? this.dailyApi : this.practiceApi;
  }

  private get roundKey(): string {
    return this.mode() === 'daily' ? KEYS.daily : ROUND_KEY;
  }

  /**
   * Shows today's daily, or a past one by its puzzle id. The guesses come from the server; the browser only keeps when the
   * round was started and the row being typed, so a reload keeps both.
   */
  loadDaily(puzzleId?: number): void {
    this.cancel();
    this.mode.set('daily');
    this.dailyPuzzleId = puzzleId;
    this.clearBoard();
    this.daily.set(null);
    this.request = this.dailyApi.load(puzzleId).subscribe({
      next: (round) => {
        const saved = readSaved(KEYS.daily);
        const same = saved?.gameId === round.gameId ? saved : null;
        this.gameId.set(round.gameId);
        this.startedAt = same?.startedAt ?? Date.now();
        this.finishedAt = same?.finishedAt;
        this.applyState(round, same ?? { currentGuess: '', categoryHint: null });
      },
      error: (error) => {
        if (error instanceof HttpErrorResponse && error.status === 404) { this.expire(); return; }
        this.status.set('error');
      },
    });
  }

  /** Rebuild the practice board from the server; a temporary failure keeps the saved round. */
  resume(): void {
    this.mode.set('practice');
    this.daily.set(null);
    const saved = readSaved(ROUND_KEY);
    if (!saved) { this.start(); return; }
    const round = saved;
    this.cancel();
    this.gameId.set(round.gameId);
    this.startedAt = round.startedAt;
    this.finishedAt = round.finishedAt;
    this.status.set('loading');
    this.request = this.practiceApi.getGame(round.gameId).subscribe({
      next: (state) => this.applyState(state, round),
      error: (error) => {
        if (error instanceof HttpErrorResponse && error.status === 404) { this.expire(); return; }
        this.status.set('error');
      },
    });
  }

  /** After a failed load: fetch the saved round again, or ask for a new game when there was none. */
  retry(): void {
    if (this.status() !== 'error') return;
    if (this.mode() === 'daily') this.loadDaily(this.dailyPuzzleId);
    else if (this.gameId()) this.resume();
    else this.start();
  }

  /**
   * Shows the server's copy of the round. Returns whether the pending guess was among the saved ones,
   * so a retry is no longer needed.
   */
  private applyState(state: SavedGame, saved: Pick<SavedRound, 'currentGuess' | 'categoryHint' | 'pendingGuess'>): boolean {
    if (!isWordLength(state.wordLength)) { this.expire(); return false; }
    this.wordLength.set(state.wordLength);
    this.attempts.set(state.guesses.map(g => ({ word: g.word, score: g.score })));
    this.letterStatuses.set(state.guesses.reduce((keys, g) =>
      mergeKeyboardStatuses(keys, g.word, g.score), {} as Record<string, LetterStatus>));
    this.categoryHint.set(state.categoryHint ?? (typeof saved.categoryHint === 'string' ? saved.categoryHint : null));
    if (this.mode() === 'daily') this.daily.set(state as DailyRound);
    this.letterHint.set(state.letterHint);
    const acknowledged = state.guesses.some(g => g.requestId === saved.pendingGuess?.id);
    this.pendingGuess = acknowledged ? undefined : saved.pendingGuess;
    this.currentGuess.set(state.complete || acknowledged ? '' :
      typeof saved.currentGuess === 'string' ? saved.currentGuess.slice(0, state.wordLength) : '');
    this.message.set('');
    this.result.set(null);
    if (state.complete) {
      this.finishedAt ??= Date.now();
      const timeMs = state.won ? Math.max(0, this.finishedAt - this.startedAt) : null;
      const result = { won: state.won, answer: state.answer!, guesses: state.guesses.length, timeMs };
      if (this.mode() === 'practice') recordGame(state.wordLength, result, state.gameId);
      this.result.set(result);
      this.status.set('complete');
    } else {
      this.status.set('playing');
    }
    this.persist();
    return acknowledged;
  }

  /**
   * After a failed guess, or one that does not follow the board (another tab guessed too), the server's
   * saved round is the truth. A lost response may still have used up a guess, so reload it before the
   * player can type something else.
   */
  private reconcile(failure?: string): void {
    this.status.set('validating');
    this.request = this.rounds.getGame(this.gameId()).subscribe({
      next: (state) => {
        // Keys typed ahead were meant for a board that may have changed; drop them rather than replay them later.
        this.queued = [];
        const acknowledged = this.applyState(state, {
          currentGuess: this.currentGuess(), categoryHint: this.categoryHint(), pendingGuess: this.pendingGuess,
        });
        if (failure && !acknowledged && this.status() === 'playing') this.message.set(failure);
      },
      error: (error) => {
        if (error instanceof HttpErrorResponse && error.status === 404) { this.expire(); return; }
        this.queued = [];
        if (failure) this.message.set(failure);
        this.status.set('playing');
      },
    });
  }

  private persist(): void {
    if (!this.gameId()) return;
    try {
      localStorage.setItem(this.roundKey, JSON.stringify({
        gameId: this.gameId(), startedAt: this.startedAt, finishedAt: this.finishedAt,
        currentGuess: this.currentGuess(), categoryHint: this.categoryHint(), pendingGuess: this.pendingGuess,
      }));
    } catch { /* Blocked storage: the round lasts for this visit only. */ }
  }

  /** Empties the board before another round loads onto it. */
  private clearBoard(): void {
    this.pendingGuess = undefined;
    this.finishedAt = undefined;
    this.gameId.set('');
    this.attempts.set([]);
    this.currentGuess.set('');
    this.letterStatuses.set({});
    this.message.set('');
    this.result.set(null);
    this.categoryHint.set(null);
    this.letterHint.set(null);
    this.hintLoading.set(false);
    this.hintError.set('');
    this.status.set('loading');
  }

  /** Begins a fresh practice game, dropping whatever was on the board. */
  start(length: WordLength = this.wordLength()): void {
    this.cancel();
    this.mode.set('practice');
    this.daily.set(null);
    try { localStorage.removeItem(ROUND_KEY); } catch { /* Storage may be blocked. */ }
    this.wordLength.set(length);
    try {
      localStorage.setItem(LENGTH_KEY, String(length));
    } catch {
      // Storage blocked: the choice lasts for this visit only.
    }
    this.clearBoard();

    this.request = this.practiceApi.startGame(length).subscribe({
      next: (game) => {
        this.gameId.set(game.gameId);
        this.startedAt = Date.now();
        this.status.set('playing');
        this.persist();
      },
      error: () => {
        this.status.set('error');
      },
    });
  }

  /** Like {@link start}, but an unfinished game with guesses on the board is recorded as a loss first. */
  newGame(length: WordLength = this.wordLength()): void {
    if (this.status() === 'validating' || this.status() === 'revealing') return;
    if (this.inProgress() && this.mode() === 'practice') {
      recordGame(this.wordLength(), { won: false, guesses: this.attempts().length, timeMs: null }, this.gameId());
    }
    this.start(length);
  }

  /** A key from the on-screen or physical keyboard: a letter, "Enter" or "Backspace". */
  press(key: string): void {
    // Fast typists start the next word while the last one is being checked or is still flipping; keep those keys.
    if (this.status() === 'validating' || this.status() === 'revealing') {
      if (key === 'Enter' || key === 'Backspace' || /^[a-zA-Z]$/.test(key)) this.queued.push(key);
      return;
    }
    if (this.status() !== 'playing' && this.status() !== 'loading') return;
    // Resume must finish before typing or submitting against the existing server round.
    if (this.status() === 'loading' && this.gameId()) return;

    if (key === 'Enter') {
      this.submit();
    } else if (key === 'Backspace') {
      this.currentGuess.update((guess) => guess.slice(0, -1));
    } else if (/^[a-zA-Z]$/.test(key) && this.currentGuess().length < this.wordLength()) {
      this.currentGuess.update((guess) => guess + key.toLowerCase());
    }
    this.persist();
  }

  /** Ends the round as a loss and shows the word. Counts in the stats like any other loss. */
  giveUp(): void {
    if (this.status() !== 'playing' || !this.gameId()) return;
    this.status.set('validating');
    this.queued = [];
    this.request = this.rounds.giveUp(this.gameId()).subscribe({
      next: (state) => {
        this.applyState(state, { currentGuess: '', categoryHint: this.categoryHint() });
      },
      error: (error) => {
        if (error instanceof HttpErrorResponse && error.status === 404) { this.expire(); return; }
        const failure = serverMessage(error) ?? 'Could not show the word. Please try again.';
        // A rate limit saved nothing; anything else may have ended the round, so read it back from the server.
        if (error instanceof HttpErrorResponse && (error.status === 400 || error.status === 429)) {
          this.status.set('playing');
          this.message.set(failure);
          return;
        }
        this.reconcile(failure);
      },
    });
  }

  /** Asks the server for a hint. Each kind is fetched once per game and then kept. */
  revealHint(type: HintType): void {
    if (this.status() !== 'playing' || this.hintLoading()) return;
    if (type === 'category' ? this.categoryHint() : this.letterHint()) return;

    this.hintLoading.set(true);
    this.hintError.set('');
    this.hintRequest = this.rounds.requestHint(this.gameId(), type).subscribe({
      next: (hint) => {
        if (hint.category) this.categoryHint.set(hint.category);
        if (hint.position && hint.letter) this.letterHint.set({ position: hint.position, letter: hint.letter });
        this.hintLoading.set(false);
        this.persist();
      },
      error: (error) => {
        if (error instanceof HttpErrorResponse && error.status === 404) {
          this.expire();
          return;
        }
        this.hintError.set(serverMessage(error) ?? 'Could not load your hint. Please try again.');
        this.hintLoading.set(false);
      },
    });
  }

  private submit(): void {
    const guess = this.currentGuess();
    const length = this.wordLength();

    if (!this.gameId()) {
      this.message.set('Still starting the game. Please wait.');
      return;
    }
    if (guess.length !== length) {
      this.message.set(`Guess must be ${length} letters.`);
      this.rejected.update((n) => n + 1);
      return;
    }

    this.message.set('');
    this.status.set('validating');
    // A failed response may still have committed on the server. Retry with the same ID.
    if (this.pendingGuess?.word !== guess) this.pendingGuess = { word: guess, id: crypto.randomUUID() };
    this.persist();
    this.request = this.rounds.submitGuess(this.gameId(), guess, this.pendingGuess.id).subscribe({
      next: (result) => {
        this.pendingGuess = undefined;
        this.applyResult(guess, result);
        this.persist();
      },
      error: (error) => {
        if (error instanceof HttpErrorResponse && error.status === 404) {
          this.expire();
          return;
        }
        const failure = serverMessage(error) ?? 'Error checking the word. Please try again.';
        // A rejected word (400) or a rate limit (429) saved nothing; anything else may have.
        if (error instanceof HttpErrorResponse && (error.status === 400 || error.status === 429)) {
          this.queued = [];
          // The daily turns away a word that is not in the list this way; the row shakes as in practice.
          if (error.status === 400) this.rejected.update((n) => n + 1);
          this.message.set(failure);
          this.status.set('playing');
          return;
        }
        this.reconcile(failure);
      },
    });
  }

  private expire(): void {
    this.cancel();
    this.hintLoading.set(false);
    this.hintError.set('');
    this.message.set('');
    // A missing server session is not a player's loss. Keep their board visible until
    // they choose a fresh game, and do not write a result to local statistics.
    this.status.set('expired');
    if (this.mode() === 'practice') try { localStorage.removeItem(ROUND_KEY); } catch { /* Storage may be blocked. */ }
  }

  private applyResult(guess: string, result: GuessResult): void {
    const score = result.score;
    if (!result.valid || !score) {
      this.message.set('Not in the word list. Try again.');
      this.rejected.update((n) => n + 1);
      // The word stays on the row to fix, so keys typed ahead for the next word are dropped.
      this.queued = [];
      this.status.set('playing');
      return;
    }
    // The server counts every guess on this round. If that is not one more than the board shows,
    // another tab or a lost response got in between: show the saved round instead.
    if (result.attemptsRemaining !== undefined && MAX_ATTEMPTS - result.attemptsRemaining !== this.attempts().length + 1) {
      this.currentGuess.set(''); // this guess was saved too
      this.reconcile();
      return;
    }

    this.attempts.update((attempts) => [...attempts, { word: guess, score }]);
    this.currentGuess.set('');
    this.status.set('revealing');
    if (result.complete) this.finishedAt = Date.now();
    if (result.category) this.categoryHint.set(result.category);

    const length = this.wordLength();
    const guesses = this.attempts().length;
    const keyboard = mergeKeyboardStatuses(this.letterStatuses(), guess, score);

    // The keyboard and the outcome wait for the last tile to finish flipping.
    this.after(revealTime(length), () => {
      this.letterStatuses.set(keyboard);

      if (!result.complete) {
        this.message.set('');
        this.status.set('playing');
        const keys = this.queued;
        this.queued = [];
        keys.forEach((key) => this.press(key));
        return;
      }
      this.queued = [];

      const won = result.won === true;
      const answer = result.answer ?? guess;
      const timeMs = won ? (this.finishedAt ?? Date.now()) - this.startedAt : null;
      if (this.mode() === 'practice') recordGame(length, { won, guesses, timeMs }, this.gameId());
      this.result.set({ won, answer, guesses, timeMs });
      this.message.set(won ? "Congratulations! You've guessed the word." : `Game over! The word was ${answer.toUpperCase()}.`);
      this.status.set('complete');
    });
  }

  private after(delay: number, callback: () => void): void {
    const timer = setTimeout(() => {
      this.timers = this.timers.filter((t) => t !== timer);
      callback();
    }, delay);
    this.timers.push(timer);
  }

  private cancel(): void {
    this.queued = [];
    this.request?.unsubscribe();
    this.hintRequest?.unsubscribe();
    this.timers.forEach((timer) => clearTimeout(timer));
    this.timers = [];
  }
}

function revealTime(wordLength: number): number {
  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return reducedMotion ? 0 : (wordLength - 1) * FLIP_STAGGER_MS + FLIP_DURATION_MS;
}

/** A round saved under this key, or null when there is none or it is damaged. */
function readSaved(key: string): SavedRound | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (typeof value?.gameId === 'string' && Number.isFinite(value.startedAt)) return value;
  } catch { /* Missing or damaged storage starts a fresh round. */ }
  return null;
}

function readStoredLength(): WordLength {
  try {
    const stored = Number(localStorage.getItem(LENGTH_KEY));
    return isWordLength(stored) ? stored : DEFAULT_WORD_LENGTH;
  } catch {
    return DEFAULT_WORD_LENGTH;
  }
}

/** The API reports problems as `{ error: "..." }`. */
function serverMessage(error: unknown): string | null {
  const body = error instanceof HttpErrorResponse ? error.error : null;
  return body && typeof body.error === 'string' ? body.error : null;
}
