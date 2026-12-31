import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, effect, inject, input, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { GameApi, GameState, GridCrowd, GuessRecord, League, isMiss } from '../../core/game-api';
import { GameStore } from '../../core/game-store';
import { loadFromRoute } from '../../core/puzzle-route';
import { Avatar } from '../../shared/avatar/avatar';
import { GameShell } from '../../shared/game-shell/game-shell';
import { PlayerSearch } from '../../shared/player-search/player-search';

/** A team along the top or down the side: the franchise under its name today. */
export interface BenchTeam {
  teamId: number;
  name: string;
  abbreviation: string;
  logoUrl: string | null;
}

export interface BenchPayload {
  rows: BenchTeam[];
  columns: BenchTeam[];
  maxMisses: number;
}

/** What a name was told: its square, and for a miss which of the square's two teams the player did have. */
export interface BenchFeedback {
  square: number;
  row?: boolean;
  column?: boolean;
}

export interface BenchPick {
  playerId: number;
  name: string;
  headshotUrl: string | null;
}

/** Once the grid is over: how many players fit each square, and the best known of them. */
export interface BenchAnswer {
  squares: { square: number; count: number; best: BenchPick[] }[];
}

/** One square as the board draws it. */
export interface BenchSquare {
  index: number;
  row: BenchTeam;
  column: BenchTeam;
  /** The name that fills it, once one does. */
  filled: GuessRecord<BenchFeedback> | null;
  /** Names tried here that did not fit. */
  missed: GuessRecord<BenchFeedback>[];
}

export const SIZE = 3;
export const WIN_AT = 6;

/** The nine squares, row by row, with what has been named in each. */
export function benchSquares(payload: BenchPayload, guesses: GuessRecord<BenchFeedback>[]): BenchSquare[] {
  return Array.from({ length: SIZE * SIZE }, (_, index) => {
    const here = guesses.filter((g) => squareOf(g) === index);
    return {
      index,
      row: payload.rows[Math.floor(index / SIZE)],
      column: payload.columns[index % SIZE],
      filled: here.find((g) => g.correct) ?? null,
      missed: here.filter((g) => !g.correct),
    };
  });
}

/** The square a guess named, from its saved place ("4") or, failing that, its feedback. */
export function squareOf(guess: GuessRecord<BenchFeedback>): number {
  const place = guess.place === undefined ? NaN : Number(guess.place);
  return Number.isInteger(place) ? place : (guess.feedback?.square ?? -1);
}

/** "Boston Celtics × Los Angeles Lakers": a square's two teams, row first. */
export function squareName(square: Pick<BenchSquare, 'row' | 'column'>): string {
  return `${square.row.name} × ${square.column.name}`;
}

/** What the last name was told, in words. */
export function missNote(guess: GuessRecord<BenchFeedback>, square: BenchSquare): string {
  const had = [guess.feedback?.row ? square.row.name : null, guess.feedback?.column ? square.column.name : null].filter(Boolean);
  if (had.length === 0) return `${guess.name} played for neither team.`;
  const never = guess.feedback?.row ? square.column.name : square.row.name;
  return `${guess.name} played for the ${had[0]}, but never the ${never}.`;
}

/** The grid for sharing, a row a line: ● filled, ○ empty. Dots rather than coloured squares, as every Know Ball share is. */
export function shareGrid(squares: BenchSquare[]): string[] {
  const rows: string[] = [];
  for (let r = 0; r < SIZE; r++) rows.push(squares.slice(r * SIZE, r * SIZE + SIZE).map((s) => (s.filled ? '●' : '○')).join(''));
  return rows;
}

// A small grid on cream for the result card, in place of a headshot: the answer is nine squares, not one player.
const GRID = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#fbf5e2"/>' +
  '<g fill="none" stroke="#1d2b44" stroke-width="1.4"><rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M9.3 4v16M14.7 4v16M4 9.3h16M4 14.7h16"/></g>' +
  '<g fill="#c8442f"><circle cx="6.7" cy="6.7" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="17.3" cy="17.3" r="1.6"/></g></svg>',
);

/**
 * Both Benches: three teams along the top, three down the side. Fill each square with a player who played for both of
 * its teams. Names that fit are free; the third that does not ends the grid. Six squares of nine win the day, and once
 * it is over each name shows how many other players thought of it.
 */
@Component({
  selector: 'app-both-benches',
  imports: [Avatar, GameShell, NgTemplateOutlet, PlayerSearch],
  providers: [GameStore],
  template: `
    <app-game-shell
      name="Both Benches" trim="var(--red)" includeInactive practice [leagues]="['nba', 'nfl', 'mlb', 'nhl']"
      [points]="points()" [winAt]="winAt" [marks]="marks()" [shareRows]="shareRows()"
      [resultName]="filledLabel()" [resultImage]="gridIcon"
    >
      <ng-template #help><div>
        <p>Three teams run along the top of the grid and three down the side. Fill each square with a player who played for both of its teams, at any time in his career.</p>
        <p>
          Tap a square, then type a name. A player can fill only one square. Names that fit are free. A name that does not
          fit is a miss, and you are told which of the two teams he did play for. The third miss ends the grid.
        </p>
        <p>Each filled square is a point. Fill {{ winAt }} of the 9 to win and keep your streak going. Stuck? Stop here ends the grid and keeps what you have.</p>
        <p>
          When the grid is over you see how many other players named the same person in each square. The rarer your picks,
          the higher your deep cuts score, out of 900.
        </p>
        <p>A team counts under every name it has had: the SuperSonics count for the Thunder.</p>
      </div></ng-template>

      @if (state(); as s) {
        @let sq = squares();
        @let live = s.status === 'playing';

        <div class="board" [class.busy]="store.busy()" role="group" aria-label="Grid">
          <div class="corner">
            @if (live) {
              <span class="strikes" role="img" [attr.aria-label]="missesLeft() + ' of ' + maxMisses() + ' misses left'">
                @for (m of strikes(); track $index) { <i [class.used]="m"></i> }
              </span>
            } @else {
              <b>{{ points() }}/9</b>
            }
          </div>
          @for (team of payload().columns; track team.teamId) {
            <div class="team top">
              <ng-container *ngTemplateOutlet="badge; context: { $implicit: team }" />
            </div>
          }
          @for (row of rowIndexes; track row) {
            <div class="team side">
              <ng-container *ngTemplateOutlet="badge; context: { $implicit: payload().rows[row] }" />
            </div>
            @for (cell of sq.slice(row * 3, row * 3 + 3); track cell.index) {
              <button
                type="button" class="cell"
                [class.filled]="cell.filled" [class.scored]="!!crowdFor(cell.index)" [class.on]="live && selected() === cell.index" [class.missed]="!cell.filled && cell.missed.length"
                [attr.aria-label]="cellLabel(cell)" [attr.aria-pressed]="live && !cell.filled ? selected() === cell.index : null"
                [disabled]="!live && !cell.filled" (click)="choose(cell)"
              >
                @if (cell.filled; as f) {
                  <app-avatar [src]="f.headshotUrl" [name]="f.name" />
                  <span class="nm">{{ f.name }}</span>
                  @if (crowdFor(cell.index); as c) {
                    <span class="pct" [class.rare]="c.percent <= 10">{{ c.percent }}%</span>
                  }
                } @else if (live) {
                  <span class="plus" aria-hidden="true">+</span>
                } @else {
                  <span class="none">{{ answerCount(cell.index) }} fit</span>
                }
              </button>
            }
          }
        </div>

        @if (note(); as n) {
          <p class="note" [class.hit]="n.hit" role="status">{{ n.text }}</p>
        }

        @if (live) {
          @if (picked(); as p) {
            <div class="ask">
              <span class="kb-label">{{ squareName(p) }}</span>
              <app-player-search
                label="Name a player for this square" [placeholder]="'Played for both · ' + missesLeft() + (missesLeft() === 1 ? ' miss' : ' misses') + ' left'"
                [includeInactive]="true" [puzzleId]="s.puzzleId" [league]="s.league ?? 'nba'" [disabled]="store.busy()"
                (selected)="name(p.index, $event.id)"
              />
            </div>
          } @else {
            <p class="hint">Tap an empty square to name a player for it.</p>
          }

          <div class="stop">
            @if (confirming()) {
              <span>End the grid with {{ points() }} filled? {{ (points() ?? 0) >= winAt ? 'That wins the day.' : 'It takes ' + winAt + ' to win.' }}</span>
              <button type="button" class="kb-btn primary" [disabled]="store.busy()" (click)="stop()">Stop here</button>
              <button type="button" class="kb-btn" (click)="confirming.set(false)">Keep going</button>
            } @else {
              <button type="button" class="kb-link" [disabled]="store.busy()" (click)="confirming.set(true)">Stop here</button>
            }
          </div>
        } @else {
          @if (crowd(); as c) {
            @if (c.plays) {
              <p class="deep"><b>{{ c.deepCuts }}</b> deep cuts · {{ c.plays }} other {{ c.plays === 1 ? 'player' : 'players' }} finished this grid</p>
            } @else {
              <p class="first">You are the first to finish this grid. Come back later to see how rare your picks were.</p>
            }
          }
          <ol class="answers" aria-label="Answers">
            @for (cell of sq; track cell.index) {
              <li>
                <span class="kb-label">{{ cell.row.abbreviation }} × {{ cell.column.abbreviation }} · {{ answerCount(cell.index) }} fit</span>
                <span class="list">{{ answerLine(cell.index) }}</span>
                @if (popularLine(cell.index); as line) {
                  <span class="list">{{ line }}</span>
                }
              </li>
            }
          </ol>
        }
      }

      <ng-template #badge let-team>
        @if (team.logoUrl && !failedLogos().has(team.teamId)) {
          <img [src]="team.logoUrl" alt="" (error)="logoFailed(team.teamId)" />
        } @else {
          <span class="abbr" aria-hidden="true">{{ team.abbreviation }}</span>
        }
        <span class="tn">{{ team.name }}</span>
      </ng-template>
    </app-game-shell>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .board {
      display: grid; grid-template-columns: minmax(56px, .8fr) repeat(3, minmax(0, 1fr)); gap: var(--space-1);
      padding: var(--space-2); border: 2px solid var(--navy); border-radius: var(--radius-md); background: var(--surface); box-shadow: var(--card-lift);
    }
    .board.busy .cell { pointer-events: none; }
    .corner { display: grid; place-items: center; }
    .corner b { font: 400 var(--fs-xl)/1 var(--display); color: var(--navy); }
    .strikes { display: flex; gap: var(--space-1); }
    .strikes i { width: 12px; height: 12px; border-radius: 50%; border: 2px solid var(--red); }
    .strikes i.used { background: var(--red); }
    .team { display: grid; justify-items: center; align-content: center; gap: 2px; min-width: 0; padding: var(--space-1) 2px; text-align: center; }
    .team img { width: 40px; height: 40px; padding: calc(3px * var(--logo-pad)); border-radius: var(--radius-sm); object-fit: contain; background: var(--logo-ground); }
    .abbr {
      display: grid; place-items: center; width: 40px; height: 40px; border-radius: 50%; background: var(--navy); color: var(--cream);
      font: 700 var(--fs-xs)/1 var(--font); letter-spacing: .04em;
    }
    .tn { font-size: var(--fs-xs); line-height: 1.15; color: var(--muted); overflow-wrap: anywhere; }
    .cell {
      position: relative; display: grid; justify-items: center; align-content: center; gap: 2px; min-width: 0; aspect-ratio: 1; padding: var(--space-1);
      border: 2px solid var(--navy); border-radius: var(--radius-sm); background: var(--surface-2); color: var(--text); font: inherit; cursor: pointer;
      transition: background var(--dur-fast) ease, transform var(--dur-fast) ease;
    }
    .cell:hover:not(:disabled):not(.filled):not(.on) { background: var(--miss-line); }
    .cell.on { background: var(--mustard); color: var(--mustard-ink); transform: scale(1.03); }
    .cell.missed { border-style: dashed; border-color: var(--red); }
    .cell.filled { background: var(--surface); border-color: var(--teal); cursor: default; animation: bb-fill var(--dur-base) ease-out; }
    .cell:disabled { cursor: default; }
    .cell app-avatar { --size: 44px; }
    .nm { font-size: var(--fs-xs); font-weight: 700; line-height: 1.1; overflow-wrap: anywhere; }
    .pct { position: absolute; top: 3px; right: 3px; padding: 1px 5px; border-radius: var(--radius-pill); background: var(--navy); color: var(--cream); font-size: var(--fs-xs); font-weight: 700; }
    .pct.rare { background: var(--gold); color: var(--mustard-ink); }
    .plus { font: 400 var(--fs-2xl)/1 var(--display); color: var(--muted); }
    .none { font-size: var(--fs-xs); color: var(--muted); }
    @keyframes bb-fill { from { transform: scale(.92); } }
    @media (prefers-reduced-motion: reduce) { .cell { transition: none; } .cell.filled { animation: none; } }

    .note { margin: 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--surface); border-left: 4px solid var(--red); }
    .note.hit { border-left-color: var(--teal); }
    .ask { display: grid; gap: var(--space-1); }
    .hint { margin: 0; color: var(--muted); }
    .stop { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
    .first { margin: 0; }
    .deep { margin: 0; font-size: var(--fs-lg); }
    .deep b { font: 400 var(--fs-2xl)/1 var(--display); color: var(--red); }
    .answers { list-style: none; margin: 0; padding: 0; display: grid; }
    .answers li { display: grid; gap: 2px; padding: var(--space-2) var(--space-1); border-bottom: 1px dashed var(--miss-line); }
    .answers .list { font-size: var(--fs-sm); }

    @media (max-width: 420px) {
      .board { gap: 3px; padding: var(--space-1); grid-template-columns: 48px repeat(3, minmax(0, 1fr)); }
      .team img, .abbr { width: 30px; height: 30px; }
      .tn { display: none; }
      .cell app-avatar { --size: 32px; }
      /* The share sits beside the face here, where there is no corner to spare. */
      .cell.scored app-avatar { justify-self: start; }
      .pct { padding: 1px 3px; }
    }
    /* Room for "Thompson" on one line. */
    @media (max-width: 360px) {
      .board { grid-template-columns: 34px repeat(3, minmax(0, 1fr)); }
      .strikes { gap: 2px; }
      .strikes i { width: 10px; height: 10px; }
      .corner b { font-size: var(--fs-md); }
      .cell { padding: 2px 0; }
      .cell.scored app-avatar { --size: 30px; margin-left: 2px; }
      .pct { top: 2px; right: 1px; }
    }
  `,
})
export class BothBenches {
  /** From the address: a past or practice puzzle's id; absent for today's. */
  readonly puzzleId = input<string>();
  /** The edition from the route: "nfl", "mlb" or "nhl", or none for the NBA. */
  readonly league = input<League>();

  protected readonly store = inject(GameStore);
  private readonly api = inject(GameApi);

  protected readonly winAt = WIN_AT;
  protected readonly gridIcon = GRID;
  protected readonly rowIndexes = [0, 1, 2];
  protected readonly squareName = squareName;

  protected readonly state = computed(() => this.store.state() as GameState<BenchPayload, null, BenchFeedback, BenchAnswer> | null);
  protected readonly payload = computed(() => this.state()!.payload);
  protected readonly squares = computed(() => {
    const s = this.state();
    return s ? benchSquares(s.payload, s.guesses) : [];
  });
  protected readonly points = computed(() => (this.state() ? this.squares().filter((q) => q.filled).length : null));
  protected readonly maxMisses = computed(() => this.state()?.payload.maxMisses ?? 3);
  protected readonly missesLeft = computed(() => this.maxMisses() - (this.state()?.guesses.filter(isMiss).length ?? 0));
  protected readonly strikes = computed(() => Array.from({ length: this.maxMisses() }, (_, i) => i < this.maxMisses() - this.missesLeft()));
  protected readonly marks = computed(() => {
    const over = this.state()?.status !== 'playing';
    return this.squares().map((q) => (q.filled ? 'hit' : over ? 'miss' : ''));
  });
  protected readonly filledLabel = computed(() => `${this.points() ?? 0} of 9 filled`);

  protected readonly selected = signal<number | null>(null);
  protected readonly picked = computed(() => {
    const i = this.selected();
    const square = i === null ? null : this.squares()[i];
    return square && !square.filled ? square : null;
  });
  protected readonly confirming = signal(false);
  protected readonly failedLogos = signal<ReadonlySet<number>>(new Set());
  protected readonly crowd = signal<GridCrowd | null>(null);

  protected readonly shareRows = computed(() => {
    const rows = shareGrid(this.squares());
    const crowd = this.crowd();
    return crowd?.plays ? [...rows, `Deep cuts ${crowd.deepCuts}`] : rows;
  });

  /** What the last name was told. */
  protected readonly note = computed(() => {
    const last = this.state()?.guesses.at(-1);
    if (!last) return null;
    const square = this.squares()[squareOf(last)];
    if (!square) return null;
    if (last.correct) return { text: `${last.name} fills ${squareName(square)}.`, hit: true };
    return { text: missNote(last, square), hit: false };
  });

  constructor() {
    loadFromRoute(this.store, 'both-benches', this.puzzleId, this.league);
    // A new puzzle starts with nothing chosen.
    const puzzle = computed(() => this.state()?.puzzleId);
    effect(() => {
      puzzle();
      untracked(() => {
        this.selected.set(null);
        this.confirming.set(false);
        this.crowd.set(null);
      });
    });
    // Once a daily is over, ask what everyone else named. A practice grid is only ever yours.
    const finished = computed(() => {
      const s = this.state();
      return s && s.status !== 'playing' && !s.practice ? s.puzzleId : null;
    });
    effect(() => {
      const id = finished();
      if (id === null) return;
      untracked(() => this.api.bothBenchesCrowd(id).subscribe({ next: (crowd) => this.crowd.set(crowd), error: () => this.crowd.set(null) }));
    });
    // After a name fills the chosen square, move on to the next empty one, so the next name goes straight in.
    effect(() => {
      const squares = this.squares();
      untracked(() => {
        const i = this.selected();
        if (i === null || !squares[i]?.filled) return;
        const next = squares.find((q) => q.index > i && !q.filled) ?? squares.find((q) => !q.filled);
        this.selected.set(next ? next.index : null);
      });
    });
  }

  protected choose(square: BenchSquare): void {
    if (this.state()?.status !== 'playing' || square.filled) return;
    this.selected.set(square.index);
  }

  protected name(square: number, playerId: number): void {
    this.store.guessSquare(square, playerId);
  }

  protected stop(): void {
    this.confirming.set(false);
    this.store.giveUp();
  }

  protected logoFailed(teamId: number): void {
    this.failedLogos.update((failed) => new Set([...failed, teamId]));
  }

  protected crowdFor(square: number): { percent: number } | null {
    const crowd = this.crowd();
    const c = crowd?.squares[square];
    return crowd?.plays && c?.mine ? { percent: c.percent } : null;
  }

  protected answerCount(square: number): number {
    return this.state()?.answer?.squares[square]?.count ?? 0;
  }

  /** The names most other players put in the square, with their share; null when nobody else filled it. */
  protected popularLine(square: number): string | null {
    const crowd = this.crowd();
    const popular = crowd?.squares[square]?.popular ?? [];
    return crowd?.plays && popular.length
      ? 'Most named: ' + popular.map((p) => `${p.name} ${Math.round((100 * p.count) / crowd.plays)}%`).join(', ')
      : null;
  }

  /** The best-known players who fit the square. */
  protected answerLine(square: number): string {
    const best = this.state()?.answer?.squares[square]?.best ?? [];
    return best.length ? 'Best known: ' + best.map((p) => p.name).join(', ') : 'Nobody fits.';
  }

  protected cellLabel(square: BenchSquare): string {
    const where = squareName(square);
    // Each label starts with what the square shows, so voice control finds it by the words on screen.
    if (square.filled) {
      const crowd = this.crowdFor(square.index);
      return `${square.filled.name}${crowd ? ` ${crowd.percent}%` : ''}: ${where}`;
    }
    if (this.state()?.status !== 'playing') return `${this.answerCount(square.index)} fit: ${where}`;
    return square.missed.length ? `${where}: empty, ${square.missed.length} tried` : `${where}: empty`;
  }
}
