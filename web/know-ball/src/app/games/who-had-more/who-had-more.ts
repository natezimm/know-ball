import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { careerYears } from '../../core/career-years';
import { GameState, GuessRecord, League } from '../../core/game-api';
import { GameStore } from '../../core/game-store';
import { loadFromRoute } from '../../core/puzzle-route';
import { Avatar } from '../../shared/avatar/avatar';
import { GameShell } from '../../shared/game-shell/game-shell';

/** One side of a matchup: what the card shows. */
export interface MatchupPlayer {
  playerId: number;
  name: string;
  headshotUrl: string | null;
  position: string | null;
  fromYear: number | null;
  toYear: number | null;
}

export interface Matchup {
  /** What is compared: "Career points". */
  stat: string;
  /** Left, then right. */
  players: MatchupPlayer[];
}

export interface MatchupPayload {
  rounds: Matchup[];
}

/** What a pick was told: both numbers and which side had more. */
export interface MatchupFeedback {
  round: number;
  /** The side picked: 0 left, 1 right. */
  pick: number;
  winner: number;
  values: string[];
  approximate: boolean;
}

export interface MatchupAnswer {
  rounds: { winner: number; values: string[]; approximate: boolean }[];
}

/** One matchup as the page shows it. */
export interface MatchupRound {
  index: number;
  matchup: Matchup;
  /** The side picked; null until picked, and for a matchup the day never reached. */
  pick: number | null;
  /** Set once the numbers are known: after the pick, or for every matchup once the day is over. */
  winner: number | null;
  values: string[] | null;
  approximate: boolean;
  correct: boolean | null;
}

export const ROUNDS = 10;
export const WIN_AT = 5;
/** The wrong pick that ends the day. */
export const MAX_MISSES = 2;
/** How long a matchup's numbers stay on its cards before the next one comes up; a tap skips the wait. */
export const REVEAL_MS = 1800;

export const SIDES = ['A', 'B'];

/** The matchups with whatever is known of each: the picks made so far, and every number once the day is over. */
export function matchupRounds(payload: MatchupPayload, guesses: GuessRecord<MatchupFeedback>[], answer: MatchupAnswer | null): MatchupRound[] {
  return payload.rounds.map((matchup, index) => {
    const guess = guesses.find((g) => g.feedback?.round === index);
    const told = guess?.feedback ?? null;
    const revealed = answer?.rounds[index] ?? null;
    return {
      index,
      matchup,
      pick: told?.pick ?? null,
      winner: told?.winner ?? revealed?.winner ?? null,
      values: told?.values ?? revealed?.values ?? null,
      approximate: told?.approximate ?? revealed?.approximate ?? false,
      correct: guess ? guess.correct : null,
    };
  });
}

/** A number as the page says it: "about 38,400" when worked out from averages. */
export function shown(round: MatchupRound, side: number): string {
  const value = round.values?.[side];
  if (value == null) return '';
  return round.approximate ? `about ${value}` : value;
}

/** "2003–2023 · F": a player's years and position, whatever is known of them. */
export function facts(player: MatchupPlayer, league: League = 'nba', day: string | null = null): string {
  return [careerYears(player.fromYear, player.toYear, league, day), player.position].filter(Boolean).join(' · ');
}

/** One share mark per matchup played: ● right, ○ a miss. Matchups never reached leave no mark. */
export function shareMarks(rounds: MatchupRound[]): string {
  return rounds.filter((r) => r.correct !== null).map((r) => (r.correct ? '●' : '○')).join('');
}

// Two bars on cream for the result card, in place of a headshot: the answer is ten matchups, not one player.
const BARS = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#fbf5e2"/>' +
  '<rect x="5" y="5" width="6" height="15" fill="#b92d22"/><rect x="13" y="10" width="6" height="10" fill="#1d2b53"/></svg>',
);

/**
 * Who Had More: ten matchups, one at a time. Each shows two players and a stat; tap the one who had more. The cards turn
 * up both numbers for a moment, then the next matchup comes. A right pick is a point, and the second wrong one ends the
 * day. Five right wins; ten is perfect.
 */
@Component({
  selector: 'app-who-had-more',
  imports: [Avatar, GameShell],
  providers: [GameStore],
  template: `
    <app-game-shell
      name="Who Had More" trim="var(--red)" practice [leagues]="['nba', 'nfl', 'mlb', 'nhl']"
      [points]="points()" [winAt]="winAt" [marks]="marks()" [shareRows]="[share()]"
      [resultName]="runLabel()" [resultImage]="bars"
    >
      <ng-template #help><div>
        <p>Ten matchups a day, one at a time. Each one shows two players from the same league and one stat, such as career points. Tap the player who had more.</p>
        <p>
          Every pick shows both numbers, then the next matchup comes up. A right pick scores a point. One wrong pick is
          forgiven, and the second ends the day. The first matchups are far apart, and they get closer as you go.
        </p>
        <p>Get {{ winAt }} right to win and keep your streak going. All ten is a perfect day.</p>
        <p>
          The numbers are regular-season careers from the seasons we have on record, counted when the puzzle was made.
          NBA career totals are worked out from per-game averages, so they are rounded to the hundred and marked "about".
          NBA numbers include the ABA.
        </p>
      </div></ng-template>

      @if (state(); as s) {
        @if (up(); as r) {
          @let told = r.winner !== null;
          <section class="bout" [attr.aria-label]="'Matchup ' + (r.index + 1) + ' of ' + rounds().length">
            <header class="sign">
              <span class="kb-label">Matchup {{ r.index + 1 }} of {{ rounds().length }}</span>
              <span class="kb-label run">{{ points() }} right</span>
            </header>
            <p class="ask"><span>Who had more?</span><span class="lives">{{ missesLeft() }} {{ missesLeft() === 1 ? 'miss' : 'misses' }} left</span></p>
            <h2 class="stat">{{ r.matchup.stat }}</h2>
            <div class="sides">
              @for (p of r.matchup.players; track $index; let i = $index) {
                <button
                  type="button" class="side" [class.told]="told" [class.more]="told && r.winner === i" [class.wrong]="told && r.pick === i && r.winner !== i"
                  [disabled]="store.busy()" (click)="pick(i)">
                  <app-avatar [src]="p.headshotUrl" [name]="p.name" />
                  <b>{{ p.name }}</b>
                  @if (told) {
                    <strong class="figure">{{ value(r, i) }}</strong>
                  } @else {
                    <small>{{ factsOf(p) }}</small>
                  }
                </button>
                @if (i === 0) { <span class="vs" aria-hidden="true">VS</span> }
              }
            </div>
          </section>
        }

        @if (note(); as n) {
          <p class="note" [class.hit]="n.hit" role="status">{{ n.text }}</p>
        }

        @if (tape().length) {
          <ol class="tape" [attr.aria-label]="s.answer ? 'Every matchup' : 'Matchups so far'">
            @for (round of tape(); track round.index) {
              <li [class.miss]="round.correct === false" [class.unplayed]="round.correct === null">
                <span class="num">{{ round.index + 1 }}</span>
                <div class="what">
                  <small class="kb-label">{{ round.matchup.stat }}</small>
                  @for (p of round.matchup.players; track p.playerId; let i = $index) {
                    <span class="row" [class.won]="round.winner === i">
                      <span class="name">{{ p.name }}@if (round.pick === i) {<span class="picked" role="img" [attr.aria-label]="round.correct ? 'your pick, right' : 'your pick, wrong'"> {{ round.correct ? '✓' : '✗' }}</span>}</span>
                      <span class="val">{{ value(round, i) }}</span>
                    </span>
                  }
                </div>
              </li>
            }
          </ol>
        }
      }
    </app-game-shell>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .bout { display: grid; gap: var(--space-2); padding: var(--space-3); border: 2px solid var(--navy); border-radius: var(--radius-md); background: var(--surface); box-shadow: var(--card-lift); }
    .sign { display: flex; justify-content: space-between; gap: var(--space-2); flex-wrap: wrap; }
    .run { color: var(--red); }
    .ask { display: flex; justify-content: space-between; gap: var(--space-2); margin: 0; color: var(--muted); font-size: var(--fs-sm); }
    .stat { margin: 0; font: 400 var(--fs-xl)/1.15 var(--display); }
    .sides { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: stretch; gap: var(--space-2); }
    .side {
      display: grid; justify-items: center; align-content: start; gap: var(--space-1); min-height: 44px; padding: var(--space-3) var(--space-2);
      border: 2px solid var(--navy); border-radius: var(--radius-md); background: var(--surface-2); color: var(--text); font: inherit; cursor: pointer;
      transition: transform var(--dur-fast) ease, background var(--dur-fast) ease;
    }
    /* Only where there is a pointer to hover: on a phone the last tap would keep the next matchup's card lit. */
    @media (hover: hover) {
      .side:hover:not(:disabled):not(.told) { transform: translateY(-2px); background: var(--surface); box-shadow: 3px 3px 0 var(--red); }
    }
    .side.more { border-color: var(--teal); background: var(--surface); box-shadow: inset 0 0 0 2px var(--teal); }
    .side.wrong { border-color: var(--bad); box-shadow: inset 0 0 0 2px var(--bad); }
    .figure { font: 400 var(--fs-lg)/1.15 var(--display); font-variant-numeric: tabular-nums; }
    .side.more .figure { color: var(--teal); }
    .side.wrong .figure { color: var(--bad); }
    .side:disabled { cursor: progress; opacity: .8; }
    .side app-avatar { --size: 72px; }
    .side b { font: 400 var(--fs-lg)/1.15 var(--display); text-align: center; overflow-wrap: anywhere; }
    .side small { color: var(--muted); font-size: var(--fs-sm); text-align: center; }
    .vs { align-self: center; font: 400 var(--fs-lg)/1 var(--display); color: var(--red); }
    @media (prefers-reduced-motion: reduce) { .side { transition: none; } .side:hover:not(:disabled):not(.told) { transform: none; } }
    @media (max-width: 400px) { .side app-avatar { --size: 56px; } .side { padding: var(--space-2) var(--space-1); } }
    /* "Mahomes" and "Marichal" stay whole on the narrowest phones. */
    @media (max-width: 359px) { .side b { font-size: var(--fs-md); } .sides { gap: var(--space-1); } }

    .note { margin: 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--surface); border-left: 4px solid var(--red); }
    .note.hit { border-left-color: var(--teal); }

    .tape { list-style: none; margin: 0; padding: 0; display: grid; }
    .tape li { display: flex; gap: var(--space-2); padding: var(--space-2) var(--space-1); border-bottom: 1px dashed var(--miss-line); }
    .tape .num { flex: none; width: 24px; height: 24px; display: grid; place-items: center; border-radius: 50%; background: var(--teal); color: var(--cream); font-size: var(--fs-xs); font-weight: 700; }
    .tape li.miss .num { background: var(--bad); }
    .tape li.unplayed { color: var(--muted); }
    .tape li.unplayed .num { background: var(--muted); }
    .what { flex: 1; min-width: 0; display: grid; gap: 2px; }
    .row { display: flex; justify-content: space-between; gap: var(--space-2); }
    .row .name { min-width: 0; overflow-wrap: anywhere; }
    .row .val { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .row.won { font-weight: 700; }
    .picked { color: var(--teal); }
    .tape li.miss .picked { color: var(--bad); }
  `,
})
export class WhoHadMore {
  /** From the address: a past or practice puzzle's id; absent for today's. */
  readonly puzzleId = input<string>();
  /** The edition from the route: "nfl", "mlb" or "nhl", or none for the NBA. */
  readonly league = input<League>();

  protected readonly store = inject(GameStore);
  protected readonly winAt = WIN_AT;
  protected readonly bars = BARS;

  protected readonly state = computed(() => this.store.state() as GameState<MatchupPayload, null, MatchupFeedback, MatchupAnswer> | null);
  protected readonly rounds = computed(() => {
    const s = this.state();
    return s ? matchupRounds(s.payload, s.guesses, s.answer) : [];
  });
  /** The matchup up now; null once the day is over. */
  protected readonly current = computed(() => (this.state()?.status === 'playing' ? (this.rounds()[this.state()!.guesses.length] ?? null) : null));
  /** The matchup just picked, held up with its numbers for a moment before the next one. */
  private readonly reveal = signal<number | null>(null);
  private revealTimer?: ReturnType<typeof setTimeout>;
  /** The matchup on the cards: the one just picked while its numbers show, then the one to play. */
  protected readonly up = computed(() => {
    const current = this.current();
    const held = this.reveal();
    return current && held !== null ? this.rounds()[held] : current;
  });
  protected readonly missesLeft = computed(() => MAX_MISSES - this.rounds().filter((r) => r.correct === false).length);
  protected readonly points = computed(() => (this.state() ? this.rounds().filter((r) => r.correct).length : null));
  protected readonly marks = computed(() => this.rounds().map((r) => (r.correct === null ? '' : r.correct ? 'hit' : 'miss')));
  protected readonly share = computed(() => shareMarks(this.rounds()));
  protected readonly runLabel = computed(() => {
    const points = this.points() ?? 0;
    return points === ROUNDS ? 'A perfect ten' : `${points} right`;
  });
  /** The matchups played, newest first while the day goes on; every matchup, in order, once it is over. */
  protected readonly tape = computed(() => {
    const rounds = this.rounds();
    return this.state()?.answer ? rounds : rounds.filter((r) => r.correct !== null).reverse();
  });

  /** What the last pick was told. */
  protected readonly note = computed(() => {
    const last = this.state()?.guesses.at(-1);
    const f = last?.feedback;
    if (!last || !f) return null;
    const round = this.rounds()[f.round];
    if (!round) return null;
    const [a, b] = round.matchup.players;
    const numbers = `${a.name} ${shown(round, 0)}, ${b.name} ${shown(round, 1)}`;
    return last.correct
      ? { text: `Right · ${numbers}`, hit: true }
      : { text: `Not ${last.name} · ${numbers}`, hit: false };
  });

  constructor() {
    loadFromRoute(this.store, 'who-had-more', this.puzzleId, this.league);
    inject(DestroyRef).onDestroy(() => clearTimeout(this.revealTimer));
    // One more pick than before on the same puzzle was just made here, so hold its numbers up. Picks already saved when
    // the page opened are not shown again.
    let seen: { puzzleId: number; picks: number } | null = null;
    effect(() => {
      const s = this.state();
      const now = s ? { puzzleId: s.puzzleId, picks: s.guesses.length } : null;
      if (now?.puzzleId === seen?.puzzleId && now?.picks === seen?.picks) return;
      const picked = now !== null && now.puzzleId === seen?.puzzleId && now.picks === seen.picks + 1;
      seen = now;
      untracked(() => {
        this.next();
        if (!picked) return;
        this.reveal.set(now.picks - 1);
        this.revealTimer = setTimeout(() => this.next(), REVEAL_MS);
      });
    });
  }

  protected pick(side: number): void {
    if (!this.current() || this.store.busy()) return;
    if (this.reveal() !== null) {
      this.next();
      return;
    }
    this.store.guessPick(SIDES[side]);
  }

  /** Puts the numbers away and brings up the matchup to play. */
  private next(): void {
    clearTimeout(this.revealTimer);
    this.reveal.set(null);
  }

  protected factsOf(player: MatchupPlayer): string {
    const s = this.state();
    return facts(player, s?.league ?? 'nba', s?.date ?? null);
  }

  protected value(round: MatchupRound, side: number): string {
    return shown(round, side);
  }
}
