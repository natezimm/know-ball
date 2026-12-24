import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { Observable, Subscription } from 'rxjs';
import { GameApi, GameSlug, GameState, League } from './game-api';

export type LoadPhase = 'loading' | 'ready' | 'unavailable' | 'error';

/**
 * One puzzle on screen. The server keeps the answer and the progress; this holds the latest
 * copy it sent, so a reload or another tab picks the game up where it was.
 */
@Injectable()
export class GameStore {
  private readonly api = inject(GameApi);
  private request?: Subscription;
  private requestedId?: number;
  /** The guess or order on its way, keyed by what it sends, so a retry of the same one reuses its request id. */
  private pending?: { puzzleId: number; key: string; requestId: string };

  readonly game = signal<GameSlug>('scouting-report');
  /** The edition on screen. A past or practice puzzle sets it from the puzzle itself. */
  readonly league = signal<League>('nba');
  readonly state = signal<GameState | null>(null);
  readonly phase = signal<LoadPhase>('loading');
  /** A guess or a new practice round is on its way to the server. */
  readonly busy = signal(false);
  /** Short notice for the player; the shell clears it after a few seconds. */
  readonly notice = signal('');
  /** Why there is nothing to play, when the phase is "unavailable". */
  readonly reason = signal('');
  /** Today's puzzle was asked for, rather than a past or practice one by its id. */
  readonly forToday = signal(true);

  readonly over = computed(() => {
    const status = this.state()?.status;
    return status === 'won' || status === 'lost';
  });
  readonly misses = computed(() => this.state()?.guesses.filter((g) => !g.correct).length ?? 0);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.request?.unsubscribe());
  }

  /** Loads today's puzzle in a league, or a past or practice one when an id is given. */
  load(game: GameSlug, puzzleId?: number, league: League = 'nba'): void {
    // A practice round arrives with its puzzle already in hand; moving to its address needs no second fetch.
    const current = this.state();
    if (puzzleId !== undefined && this.phase() === 'ready' && current?.game === game && current.puzzleId === puzzleId) {
      this.requestedId = puzzleId;
      return;
    }

    this.game.set(game);
    this.league.set(league);
    this.requestedId = puzzleId;
    this.forToday.set(puzzleId === undefined);
    this.fetch(puzzleId === undefined ? this.api.daily(game, league) : this.api.puzzle(game, puzzleId));
  }

  /** Asks again for the puzzle that failed to load. */
  retry(): void {
    const id = this.requestedId;
    this.fetch(id === undefined ? this.api.daily(this.game(), this.league()) : this.api.puzzle(this.game(), id));
  }

  /** Starts a practice round. Emits its puzzle id so the page can move to its address. */
  practice(done: (puzzleId: number) => void): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.request?.unsubscribe();
    this.request = this.api.practice(this.game(), this.league()).subscribe({
      next: (state) => {
        this.busy.set(false);
        this.accept(state);
        done(state.puzzleId);
      },
      error: (error) => {
        this.busy.set(false);
        this.notice.set(serverMessage(error) ?? 'Could not start a practice round. Please try again.');
      },
    });
  }

  guess(playerId: number): void {
    const state = this.state();
    if (!state || this.over() || this.busy()) return;
    const key = String(playerId);
    if (this.pending?.puzzleId !== state.puzzleId || this.pending?.key !== key)
      this.pending = { puzzleId: state.puzzleId, key, requestId: crypto.randomUUID() };
    this.submit(state, this.api.guess(state.game, state.puzzleId, playerId, this.pending.requestId), 'Retry your guess');
  }

  /** A map game: guesses a place, a state's postal code (Born and Raised) or a pin's "lat,lon" (Home Field). */
  guessPlace(code: string): void {
    const state = this.state();
    if (!state || this.over() || this.busy()) return;
    const key = `state:${code}`;
    if (this.pending?.puzzleId !== state.puzzleId || this.pending?.key !== key)
      this.pending = { puzzleId: state.puzzleId, key, requestId: crypto.randomUUID() };
    this.submit(state, this.api.guessPlace(state.game, state.puzzleId, code, this.pending.requestId), 'Retry your guess');
  }

  /** Who Had More: picks a side of the matchup, "A" or "B". */
  guessPick(side: string): void {
    const state = this.state();
    if (!state || this.over() || this.busy()) return;
    const key = `pick:${state.guesses.length}:${side}`;
    if (this.pending?.puzzleId !== state.puzzleId || this.pending?.key !== key)
      this.pending = { puzzleId: state.puzzleId, key, requestId: crypto.randomUUID() };
    this.submit(state, this.api.guessPick(state.game, state.puzzleId, side, this.pending.requestId), 'Retry your pick');
  }

  /** Both Benches: names a player for one square. */
  guessSquare(square: number, playerId: number): void {
    const state = this.state();
    if (!state || this.over() || this.busy()) return;
    const key = `square:${square}:${playerId}`;
    if (this.pending?.puzzleId !== state.puzzleId || this.pending?.key !== key)
      this.pending = { puzzleId: state.puzzleId, key, requestId: crypto.randomUUID() };
    this.submit(state, this.api.guessSquare(state.game, state.puzzleId, square, playerId, this.pending.requestId), 'Retry your guess');
  }

  /** A try at the whole order, in a game played that way (Draft Class): the puzzle's player ids, first pick first. */
  order(playerIds: number[]): void {
    const state = this.state();
    if (!state || this.over() || this.busy()) return;
    const key = playerIds.join(',');
    if (this.pending?.puzzleId !== state.puzzleId || this.pending?.key !== key)
      this.pending = { puzzleId: state.puzzleId, key, requestId: crypto.randomUUID() };
    this.submit(state, this.api.order(state.game, state.puzzleId, playerIds, this.pending.requestId), 'Retry your order');
  }

  /** Spends a guess on a hint. A retry of the same hint, before any other guess, reuses its request id. */
  hint(): void {
    const state = this.state();
    if (!state || this.over() || this.busy()) return;
    const key = `hint:${state.guesses.length}`;
    if (this.pending?.puzzleId !== state.puzzleId || this.pending?.key !== key)
      this.pending = { puzzleId: state.puzzleId, key, requestId: crypto.randomUUID() };
    this.submit(state, this.api.hint(state.game, state.puzzleId, this.pending.requestId), 'Retry the hint');
  }

  /** Ends the round as a loss and shows the answer. Asking twice is harmless: the server returns the same finished round. */
  giveUp(): void {
    const state = this.state();
    if (!state || this.over() || this.busy()) return;
    this.submit(state, this.api.giveUp(state.game, state.puzzleId), 'Try again');
  }

  /**
   * Sends a guess or an order. A retry of the same one reuses its request id, so the server saves it once. After a
   * network failure or a conflict the saved progress is fetched again, since the try may have landed.
   */
  private submit(state: GameState, request: Observable<GameState>, retry: string): void {
    this.busy.set(true);
    this.notice.set('');
    this.request?.unsubscribe();
    this.request = request.subscribe({
      next: (next) => {
        this.pending = undefined;
        this.busy.set(false);
        this.state.set(next);
      },
      error: (error) => {
        this.busy.set(false);
        this.notice.set(serverMessage(error) ?? 'Checking your saved progress…');
        if (!(error instanceof HttpErrorResponse) || error.status === 0 || error.status >= 500 || error.status === 409) {
          this.busy.set(true);
          this.request = this.api.puzzle(state.game, state.puzzleId).subscribe({
            next: saved => {
              // Once it is known to have landed it is done with: the same place or player may be right again later,
              // and reusing its id would make the server take the new guess for this one.
              if (saved.guesses.some((g) => g.requestId === this.pending?.requestId)) this.pending = undefined;
              this.state.set(saved);
              this.busy.set(false);
              this.notice.set('Progress restored.');
            },
            error: () => { this.busy.set(false); this.notice.set(`Could not restore progress. ${retry} or reload.`); },
          });
        }
      },
    });
  }

  private fetch(source: Observable<GameState>): void {
    this.request?.unsubscribe();
    this.state.set(null);
    this.notice.set('');
    this.busy.set(false);
    this.phase.set('loading');

    this.request = source.subscribe({
      next: (state) => this.accept(state),
      error: (error) => {
        const missing = error instanceof HttpErrorResponse && error.status === 404;
        this.reason.set(missing ? (serverMessage(error) ?? 'There is no puzzle here.') : '');
        this.phase.set(missing ? 'unavailable' : 'error');
      },
    });
  }

  private accept(state: GameState): void {
    this.state.set(state);
    this.league.set(state.league ?? 'nba');
    this.phase.set('ready');
  }
}

/** The API reports problems as `{ error: "..." }`. */
export function serverMessage(error: unknown): string | null {
  const body = error instanceof HttpErrorResponse ? error.error : null;
  return body && typeof body.error === 'string' ? body.error : null;
}
