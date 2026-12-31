import { Component, computed, effect, inject, input, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { GameState, GuessRecord, LEAGUE_NAMES, League } from '../../core/game-api';
import { GameStore } from '../../core/game-store';
import { loadFromRoute } from '../../core/puzzle-route';
import { Avatar } from '../../shared/avatar/avatar';
import { GameShell } from '../../shared/game-shell/game-shell';

type ClueState = 'ok' | 'close' | 'miss';

interface Clue {
  value: string;
  state: ClueState;
  /** "up" when the answer is higher than the guess, "down" when lower. */
  arrow?: 'up' | 'down' | null;
  label?: string | null;
  /** The team's logo, on the team clue. */
  image?: string | null;
}

type ClueKey = 'team' | 'conference' | 'division' | 'position' | 'height' | 'age' | 'number';
export type ScoutingFeedback = Record<ClueKey, Clue>;

interface ScoutingAnswer {
  playerId: number;
  name: string;
  headshotUrl: string | null;
  teamName: string | null;
  position: string | null;
  height: string | null;
  age: number | null;
  number: string | null;
}

/** The seven clues in column order, with the short header shown above each column. */
export const CLUES: { key: ClueKey; label: string; header: string }[] = [
  { key: 'team', label: 'Team', header: 'Team' },
  { key: 'conference', label: 'Conference', header: 'Conf' },
  { key: 'division', label: 'Division', header: 'Div' },
  { key: 'position', label: 'Position', header: 'Pos' },
  { key: 'height', label: 'Height', header: 'Ht' },
  { key: 'age', label: 'Age', header: 'Age' },
  { key: 'number', label: 'Number', header: '#' },
];

/** Division names are too long for a seventh of a phone screen. */
const DIVISIONS: Record<string, string> = {
  Atlantic: 'ATL', Central: 'CEN', Southeast: 'SE', Northwest: 'NW', Pacific: 'PAC', Southwest: 'SW', Metropolitan: 'MET',
};

/**
 * An NFL or MLB division is named with its conference or league, "AFC West" or "AL Central"; that has its own column, so
 * the cell shows "W" or "C".
 */
export function shortDivision(value: string): string {
  const named = /^(AFC|NFC|AL|NL) (North|South|East|West|Central)$/.exec(value);
  return named ? named[2][0] : (DIVISIONS[value] ?? value);
}

/** The clues for a league: MLB's conference is its league, AL or NL. */
export function cluesFor(league: League): typeof CLUES {
  return league === 'mlb' ? CLUES.map((c) => (c.key === 'conference' ? { ...c, label: 'League', header: 'Lg' } : c)) : CLUES;
}

const SQUARES: Record<ClueState, string> = { ok: '🟩', close: '🟨', miss: '⬜' };
const STATE_WORDS: Record<ClueState, string> = { ok: 'right', close: 'close', miss: 'wrong' };

/** One row of seven squares per guess, oldest first: the share grid. */
export function shareRows(guesses: GuessRecord<ScoutingFeedback>[]): string[] {
  return guesses
    .filter((g) => g.feedback)
    .map((g) => CLUES.map((c) => SQUARES[g.feedback![c.key].state]).join(''));
}

/** Scouting Report: guess the current player in eight tries from seven clues per guess. */
@Component({
  selector: 'app-scouting-report',
  imports: [Avatar, GameShell],
  providers: [GameStore],
  template: `
    <app-game-shell name="Scouting Report" trim="var(--teal)" practice [leagues]="['nba', 'nfl', 'mlb', 'nhl']" [shareRows]="rows()" giveUp>
      <ng-template #help><div>
        <p>Guess the current {{ leagueName() }} player in eight tries. Start with anyone.</p>
        <p>Every guess adds a row of seven clues, colored by how that player compares with the answer:</p>
        <ul class="key">
          <li><i class="ok"></i><span><b>Teal with a tick</b> is the same as the answer.</span></li>
          <li>
            <i class="close"></i>
            <span>
              <b>Striped mustard</b> is close: a team the answer used to play for, a shared position{{ positionNote() }}, or within 2 inches,
              2 years or 2 jersey numbers.
            </span>
          </li>
          <li><i class="miss"></i><span><b>Tan</b> is wrong.</span></li>
        </ul>
        <p>An arrow on height, age or number points toward the answer: ▲ means the answer is higher.</p>
        <p>Stuck? Show answer ends the round as a loss.</p>
        <p class="fine">Clues use the rosters from the day the puzzle was made, so a trade since then won't change them.</p>
      </div></ng-template>

      @if (answerLine(); as line) {
        <span answer class="kb-result-detail">{{ line }}</span>
      }

      @if (state(); as s) {
        <div class="board" role="table" aria-label="Your guesses, newest first">
          <div class="cols" role="row">
            @for (c of clues(); track c.key) {
              <span role="columnheader" [attr.aria-label]="c.label">{{ c.header }}</span>
            }
          </div>

          @if (!s.guesses.length && !over()) {
            <div class="row blank" aria-hidden="true">
              <div class="who">
                <app-avatar name="?" />
                <span>Mystery player</span>
              </div>
              @for (c of clues(); track c.key) {
                <div class="cell"></div>
              }
            </div>
          }

          @for (row of board(); track row.guess.playerId) {
            @let g = row.guess;
            <div class="row" role="row" [class.right]="g.correct" [class.fresh]="row.index >= settled()" [style.--cells]="clues().length">
              <div class="who" role="rowheader">
                <app-avatar [src]="g.headshotUrl" [name]="g.name" />
                <b>{{ g.name }}</b>
              </div>
              @if (g.feedback; as f) {
                @for (c of clues(); track c.key; let col = $index) {
                  @let clue = f[c.key];
                  <div role="cell" class="cell" [class]="clue.state" [style.--col]="col">
                    @if (c.key === 'team' && showLogo(clue)) {
                      <img [src]="clue.image" alt="" [title]="clue.label ?? clue.value" (error)="logoFailed(clue)" />
                      <small>{{ clue.value }}</small>
                    } @else {
                      <span class="value" [title]="c.key === 'division' ? clue.value : null">{{ short(c.key, clue) }}</span>
                    }
                    @if (clue.arrow) {
                      <i class="arrow" [class]="clue.arrow" aria-hidden="true">{{ clue.arrow === 'up' ? '▲' : '▼' }}</i>
                    }
                    <span class="visually-hidden">{{ describe(c.label, clue) }}</span>
                  </div>
                }
              }
            </div>
          }

        </div>

        @if (!s.guesses.length) {
          <p class="tip">Guess any current {{ leagueName() }} player. Each row shows how close that player is on all seven clues.</p>
        }
      }
    </app-game-shell>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    /* The board: one header, then one row per guess, the newest at the top, next to the guess box. */
    .board { display: grid; gap: 8px; }
    .cols, .row { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
    .cols {
      /* Tucked under the site bar, with room above the words for the bar's stripes. */
      position: sticky; top: 53px; z-index: 1; margin-top: -11px; padding: 15px 0 4px; background: var(--bg);
      font: 700 var(--fs-xs)/1 var(--font); letter-spacing: .08em; text-transform: uppercase; text-align: center; color: var(--muted);
    }
    .who { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; min-width: 0; }
    .who b { font: 400 var(--fs-md)/1.15 var(--display); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .who span { color: var(--muted); font-size: var(--fs-sm); }
    app-avatar { --size: 28px; }

    .cell {
      position: relative; display: grid; place-items: center; align-content: center; gap: 1px; min-width: 0; height: 54px;
      padding: 2px; border: 2px solid var(--miss-line); border-radius: var(--radius-sm); background: var(--miss); color: var(--miss-ink);
      font-size: var(--fs-sm); font-weight: 700; line-height: 1.1; text-align: center;
    }
    .cell.ok { background: var(--ok); color: var(--ok-ink); border-color: var(--navy); }
    .cell.close { background: var(--close) var(--clue-stripes); color: var(--close-ink); border-color: var(--navy); }
    /* A right clue carries a tick as well as its green, so no clue depends on colour alone. */
    .cell.ok::after { content: "✓"; position: absolute; top: 1px; right: 3px; font-size: var(--fs-2xs); line-height: 1; opacity: .9; }
    /* The winning row: every cell turns over, then the whole row jumps together, ringed in gold. */
    .row.right .cell { border-width: 3px; box-shadow: 0 0 0 2px var(--mustard); }
    .row.right.fresh { animation: win-jump .5s cubic-bezier(.2, 1.5, .4, 1) both; animation-delay: calc(var(--cells) * 120ms + .45s); }
    .row.right .who b::after { content: " ✓"; color: var(--ok); }
    @keyframes win-jump { 40% { transform: translateY(-8px) scale(1.02); } }
    .value { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .cell img { width: 26px; height: 26px; padding: calc(2px * var(--logo-pad)); border-radius: var(--radius-sm); object-fit: contain; background: var(--logo-ground); }
    .cell small { font-size: var(--fs-xs); letter-spacing: 0; }

    /* The arrow keeps nudging toward the answer: up for higher, down for lower. */
    .arrow { font-style: normal; font-size: var(--fs-sm); line-height: 1; animation: nudge-up 1.1s ease-in-out infinite; }
    .arrow.down { animation-name: nudge-down; }
    @keyframes nudge-up { 0%, 100% { translate: 0 1px; } 50% { translate: 0 -3px; } }
    @keyframes nudge-down { 0%, 100% { translate: 0 -1px; } 50% { translate: 0 3px; } }

    /* A new guess turns its cells over one at a time, left to right. */
    .row.fresh .cell { animation: flip .45s ease-out both; animation-delay: calc(var(--col) * 120ms); }
    .row.fresh .arrow { animation-delay: calc(var(--col) * 120ms + .45s); }
    @keyframes flip { from { transform: rotateX(90deg); } to { transform: none; } }

    .blank .cell { border-style: dashed; background: none; border-color: var(--navy); }

    @media (prefers-reduced-motion: reduce) {
      .arrow, .row.fresh .cell, .row.right.fresh { animation: none; }
    }

    .tip { margin: 0; color: var(--muted); font-size: var(--fs-md); }
    .fine { color: var(--muted); font-size: var(--fs-sm); }

    .key { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .key li { display: flex; gap: 10px; align-items: baseline; }
    .key i { flex: none; width: 16px; height: 16px; border: 2px solid var(--navy); border-radius: var(--radius-sm); translate: 0 2px; }
    .key .ok { background: var(--ok); }
    .key .close { background: var(--close) var(--clue-stripes); }
    .key .miss { background: var(--miss); }

    @media (max-width: 400px) {
      .cell { height: 50px; font-size: var(--fs-xs); }
      .cols { letter-spacing: 0; }
    }
    /* Three letters (TOR, GSW, West) still fit a cell on the narrowest phones. */
    @media (max-width: 360px) {
      .cols, .row { gap: 3px; }
      .cell { padding: 1px 0; border-width: 1.5px; font-size: var(--fs-xs); letter-spacing: -.02em; }
    }
  `,
})
export class ScoutingReport {
  /** From the address: a past or practice puzzle's id; absent for today's. */
  readonly puzzleId = input<string>();
  /** From the route's data: "nfl", "mlb" or "nhl" on those editions' addresses. */
  readonly league = input<League>();

  private readonly store = inject(GameStore);
  protected readonly leagueName = computed(() => LEAGUE_NAMES[this.store.league()]);
  protected readonly positionNote = computed(() => {
    switch (this.store.league()) {
      case 'nfl': return ' or one from the same unit (offensive line, secondary and so on)';
      case 'mlb': return ' or one from the same part of the field (pitchers, infielders, outfielders)';
      case 'nhl': return ' or another forward (center, left or right wing)';
      default: return '';
    }
  });
  protected readonly clues = computed(() => cluesFor(this.store.league()));

  protected readonly state = computed(() => this.store.state() as GameState<unknown, { rosterSnapshot: boolean }, ScoutingFeedback, ScoutingAnswer> | null);
  protected readonly over = computed(() => this.store.over());
  /** The guesses as the board shows them: newest first, each with its place in the order they were made. */
  protected readonly board = computed(() => (this.state()?.guesses ?? []).map((guess, index) => ({ guess, index })).reverse());
  protected readonly rows = computed(() => shareRows(this.state()?.guesses ?? []));
  protected readonly answerLine = computed(() => {
    const a = this.state()?.answer;
    if (!a) return '';
    return [a.teamName, a.position, a.height, a.age === null ? null : `${a.age} years old`, a.number === null ? null : `#${a.number}`]
      .filter(Boolean)
      .join(' · ');
  });

  /** Rows already on the board when a puzzle loads stay still; only guesses made since turn over. */
  private readonly loaded = signal<{ puzzleId: number; guesses: number } | null>(null);
  protected readonly settled = computed(() => this.loaded()?.guesses ?? Infinity);
  private readonly brokenLogos = signal<ReadonlySet<string>>(new Set());

  constructor() {
    loadFromRoute(this.store, 'scouting-report', this.puzzleId, this.league);
    effect(() => {
      const s = this.state();
      if (s && untracked(this.loaded)?.puzzleId !== s.puzzleId) this.loaded.set({ puzzleId: s.puzzleId, guesses: s.guesses.length });
    });
  }

  protected showLogo(clue: Clue): boolean {
    return !!clue.image && !this.brokenLogos().has(clue.image);
  }

  protected logoFailed(clue: Clue) {
    if (clue.image) this.brokenLogos.update((set) => new Set(set).add(clue.image!));
  }

  /** What fits in the cell. */
  protected short(key: ClueKey, clue: Clue): string {
    if (key === 'division') return shortDivision(clue.value);
    // Hockey's "Eastern" and "Western" are cut off in a phone's cell.
    return key === 'conference' ? clue.value.replace(/^(East|West)ern$/, '$1') : clue.value;
  }

  /** The clue, its colour and its arrow in words, for screen readers. */
  protected describe(label: string, clue: Clue): string {
    const direction = clue.arrow === 'up' ? ', the answer is higher' : clue.arrow === 'down' ? ', the answer is lower' : '';
    return `${label}: ${clue.label ?? clue.value}, ${STATE_WORDS[clue.state]}${direction}`;
  }
}
