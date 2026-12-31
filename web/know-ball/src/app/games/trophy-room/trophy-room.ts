import { Component, computed, inject, input, ChangeDetectionStrategy } from '@angular/core';
import { GameState, GuessRecord, LEAGUE_NAMES, League, isHint, isMiss } from '../../core/game-api';
import { GameStore } from '../../core/game-store';
import { noticeOnMiss } from '../../core/miss-notice';
import { loadFromRoute } from '../../core/puzzle-route';
import { Avatar } from '../../shared/avatar/avatar';
import { GameShell } from '../../shared/game-shell/game-shell';
import { seasonName } from '../team-photo/team-photo';

/** One trophy on the shelf: "MVP" over "Most Valuable Player", with "AL" or "NL" when a baseball award has a winner in each. */
export interface ShelfTrophy {
  award: string;
  short: string;
  name: string;
  group?: string | null;
}

export interface TrophyPayload {
  /** NBA and NHL: the year the season started, 2022 is 2022-23. NFL and MLB: the season's one year. */
  season: number;
  trophies: ShelfTrophy[];
}

export interface TrophyTeam {
  city: string;
  name: string;
  abbreviation: string;
  logoUrl: string | null;
}

/** What a trophy's winner has given away so far: each miss opens one more, for every trophy. */
export interface TrophyHint {
  team?: TrophyTeam;
  position?: string;
  line?: string;
}

export interface TrophyClues {
  /** How many of the three hints are open: team, then position, then the season's line. */
  open: number;
  hints: TrophyHint[];
}

interface Winner {
  playerId: number;
  name: string;
  headshotUrl: string | null;
  /** The team he won it with, for the logo beside his headshot. */
  team?: TrophyTeam | null;
}

/** Sent once the game is over: who won each trophy, in shelf order. */
export interface TrophyAnswer {
  winners: Winner[];
}

/** A right name lists every trophy it fills, and the team he won them with. */
type TrophyFeedback = { slots: number[]; team?: TrophyTeam };

/** What one place on the shelf shows: a blank plate, a winner you named, or one the answer filled in after a loss. */
export interface ShelfSpot {
  index: number;
  trophy: ShelfTrophy;
  hint: TrophyHint;
  winner: Winner | null;
  missed: boolean;
  /** The logo to show: the winner's team once he is named, or the team hint while the trophy is empty. */
  team: TrophyTeam | null;
}

export const HINT_NAMES = ['team', 'position', 'stat line'] as const;

/** The shelf as it stands: every trophy with its hints, and the winner once named or revealed. */
export function shelf(payload: TrophyPayload, clues: TrophyClues | null, guesses: GuessRecord[], answer: TrophyAnswer | null): ShelfSpot[] {
  const named = new Map<number, Winner>();
  for (const g of guesses) {
    const feedback = g.feedback as TrophyFeedback | null;
    if (g.correct) for (const i of feedback?.slots ?? []) named.set(i, { playerId: g.playerId, name: g.name, headshotUrl: g.headshotUrl, team: feedback?.team ?? null });
  }
  return payload.trophies.map((trophy, index) => {
    const found = named.get(index);
    const revealed = answer?.winners[index] ?? null;
    const hint = clues?.hints[index] ?? {};
    const winner = found ?? revealed;
    return { index, trophy, hint, winner, missed: !found && !!revealed, team: winner?.team ?? hint.team ?? null };
  });
}

/**
 * Trophy Room: one season's awards on a shelf, NBA, NFL, MLB or NHL. Name each winner; one name fills every trophy that
 * player won. Each miss opens one more hint on every trophy still empty, team, then position, then the season's line,
 * and the fourth miss ends the round.
 */
@Component({
  selector: 'app-trophy-room',
  imports: [Avatar, GameShell],
  providers: [GameStore],
  template: `
    <app-game-shell
      name="Trophy Room" trim="var(--gold)" limitsMisses includeInactive practice [leagues]="['nba', 'nfl', 'mlb', 'nhl']"
      giveUp [hint]="nextHint() ? 'Skip for a clue' : ''"
      [shareRows]="rows()" [resultName]="title()" [resultImage]="resultImage()" [resultImageName]="state()?.answer?.winners?.[0]?.name ?? ''"
    >
      <ng-template #help><div>
        <p>
          The shelf holds one season's {{ leagueName() }} awards, with the winners' names left off. Name the winner of each
          trophy. {{ shelfNote() }}
        </p>
        <p>
          Naming a winner puts him on the shelf, on every trophy he won that season. Anyone else is a miss, and four misses
          ends the game.
        </p>
        <p>
          Each miss opens a hint on every empty trophy: first the winner's team, then his position, then his line that
          season.
        </p>
        <p>Stuck? Skip for a clue opens the next hint for one miss, and Show answer ends the round as a loss.</p>
        <p>Practice rounds pick any season from the shelf's past.</p>
      </div></ng-template>

      @if (state(); as s) {
        <article class="room" [attr.aria-label]="'Trophy shelf, ' + found() + ' of ' + s.payload.trophies.length + ' filled'">
          <header class="banner">
            <span class="kb-label">Trophy Room</span>
            <b>{{ title() }}</b>
          </header>

          <ol class="shelf" [class.pairs]="s.payload.trophies.length === 4" aria-label="Trophies">
            @for (spot of spots(); track spot.index) {
              <li class="trophy" [class.found]="spot.winner && !spot.missed" [class.missed]="spot.missed">
                <span class="cup" aria-hidden="true">
                  <svg viewBox="0 0 48 48" width="44" height="44">
                    <path d="M15 6h18v11a9 9 0 0 1-18 0z" />
                    <path class="handle" d="M15 10H9c0 5 2.6 8 6.6 8.6M33 10h6c0 5-2.6 8-6.6 8.6" fill="none" stroke-width="3" />
                    <path d="M22 26h4v7h-4zM16 38h16v5H16zM19 33h10v5H19z" />
                  </svg>
                </span>
                <span class="label">
                  <b>{{ spot.trophy.short }}@if (spot.trophy.group) {<span class="group">{{ spot.trophy.group }}</span>}</b>
                  <small>{{ spot.trophy.name }}</small>
                </span>
                <span class="face" [class.clue]="!spot.winner && spot.team">
                  @if (spot.winner; as w) {
                    <app-avatar class="head" [src]="w.headshotUrl" [name]="w.name" />
                    @if (spot.team; as t) {
                      <app-avatar class="badge" [src]="t.logoUrl" [name]="t.city + ' ' + t.name" />
                    }
                  } @else if (spot.team; as t) {
                    <!-- The team hint: his club's logo stands in for his face until he is named. -->
                    <app-avatar class="head" [src]="t.logoUrl" [name]="t.city + ' ' + t.name" />
                  } @else {
                    <span class="figure" aria-hidden="true"><i></i><u></u></span>
                  }
                </span>
                <span class="plate">
                  @if (spot.winner; as w) {
                    <b>{{ w.name }}</b>
                    @if (spot.missed) {
                      <span class="visually-hidden">, not named</span>
                    }
                  } @else {
                    <span class="blank">Name the winner</span>
                  }
                </span>
                @if (hasHints(spot)) {
                  <ul class="hints" [attr.aria-label]="spot.trophy.short + ' hints'">
                    @if (spot.hint.team; as t) {
                      <li class="team">{{ t.city }} {{ t.name }}</li>
                    }
                    @if (spot.hint.position; as p) {
                      <li>{{ p }}</li>
                    }
                    @if (spot.hint.line; as l) {
                      <li class="line">@for (part of l.split(' · '); track $index) {@if ($index) {{{ ' ' }}}<span class="part">{{ $last ? part : part + ' ·' }}</span>}</li>
                    }
                  </ul>
                }
              </li>
            }
          </ol>
        </article>

        <p class="count">{{ found() }} of {{ s.payload.trophies.length }} on the shelf</p>

        @if (latest(); as g) {
          @if (isHint(g) && s.status === 'playing') {
            <p class="note" role="status">Skipped for a clue@if (opened(); as hint) {<span class="opened"> · {{ hint }} hint open</span>}</p>
          } @else if (!g.correct && s.status === 'playing') {
            <p class="note" role="status">
              <b>{{ g.name }}</b> won nothing on this shelf · miss@if (opened(); as hint) {<span class="opened"> · {{ hint }} hint open</span>}
            </p>
          }
        }

        @if (s.status === 'playing' && nextHint(); as next) {
          <p class="next-hint">Next miss shows each winner's {{ next }}.</p>
        }

        @if (misses().length) {
          <ol class="misses" aria-label="Misses, newest first">
            @for (g of misses(); track g.playerId) {
              <li><app-avatar [src]="g.headshotUrl" [name]="g.name" /><s>{{ g.name }}</s></li>
            }
          </ol>
        }
      }
    </app-game-shell>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    /* A wood-panelled case with brass plates under each cup. */
    .room {
      display: grid; gap: var(--space-3); padding: var(--space-3) var(--space-2) var(--space-3); border-radius: var(--radius-md);
      border: 6px solid var(--cream); outline: 3px solid var(--navy); box-shadow: var(--card-lift);
      background:
        repeating-linear-gradient(90deg, transparent 0 46px, rgb(0 0 0 / .06) 46px 48px),
        linear-gradient(180deg, #6b4526 0%, #4f321b 100%);
    }
    .banner {
      display: grid; justify-items: center; justify-self: center; max-width: 100%; padding: var(--space-1) var(--space-4); text-align: center;
      border-radius: var(--radius-pill); background: var(--stock); color: var(--navy); border: 2px solid var(--gold);
    }
    .banner b { font: 400 var(--fs-sm)/1.2 var(--display); }
    .banner .kb-label { font-size: var(--fs-xs); }

    /* Three to a shelf, or two by two for four; a short last shelf is centred rather than left with a lone trophy at one end. */
    .shelf { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; justify-content: center; gap: var(--space-3) var(--space-2); }
    .shelf > li { flex: 0 0 calc((100% - 2 * var(--space-2)) / 3); }
    .shelf.pairs > li { flex-basis: calc((100% - var(--space-2)) / 2); }
    .trophy {
      display: grid; align-content: start; justify-items: center; gap: var(--space-1); min-width: 0; padding-bottom: var(--space-2); text-align: center;
      border-bottom: 6px solid #2f1d0f; box-shadow: 0 3px 0 rgb(255 255 255 / .08);
    }
    .cup svg { display: block; fill: rgb(246 236 210 / .35); stroke: rgb(246 236 210 / .35); }
    .found .cup svg { fill: var(--mustard); stroke: var(--mustard); filter: drop-shadow(0 0 6px rgb(224 165 38 / .55)); animation: shine var(--dur-slow, .45s) ease-out both; }
    .missed .cup svg { fill: var(--print-cream); stroke: var(--print-cream); opacity: .75; }
    @keyframes shine { from { transform: scale(.6); opacity: 0; } }
    @media (prefers-reduced-motion: reduce) { .found .cup svg { animation: none; } }

    .label { display: grid; line-height: 1.15; color: var(--print-cream); min-width: 0; }
    .label b { font: 400 var(--fs-sm)/1.2 var(--display); letter-spacing: .03em; }
    .label .group { margin-left: var(--space-1); padding: 0 var(--space-1); border-radius: var(--radius-sm); background: rgb(29 43 83 / .6); font-size: var(--fs-xs); }
    .label small { font-size: var(--fs-xs); opacity: .8; overflow-wrap: anywhere; }

    .plate {
      display: grid; justify-items: center; gap: 2px; width: 100%; max-width: 120px; min-height: 30px; padding: var(--space-1) var(--space-2); align-content: center;
      border-radius: var(--radius-sm); background: linear-gradient(180deg, #d8b45a, #a9862f); color: var(--print-navy);
      box-shadow: inset 0 0 0 1px rgb(255 255 255 / .35);
    }
    .plate b { font-size: var(--fs-xs); line-height: 1.15; overflow-wrap: anywhere; }

    /* A round frame above each plate: a blank figure, then the team's logo as a hint, then his headshot with the logo on its corner. */
    .face {
      --face: 60px; position: relative; display: grid; place-items: center; width: var(--face); height: var(--face); border-radius: 50%;
      background: rgb(255 255 255 / .07); border: 2px dashed rgb(246 236 210 / .45);
    }
    .face .head { --size: calc(var(--face) - 6px); border: none; }
    .face.clue { border-style: solid; border-color: rgb(246 236 210 / .6); }
    .face.clue .head { opacity: .85; }
    .found .face { border: 3px solid var(--mustard); }
    .missed .face { border: 3px solid var(--red); }
    .missed .face .head { filter: grayscale(1); opacity: .75; }
    .face .badge { --size: 24px; position: absolute; right: -4px; bottom: -4px; border: 2px solid var(--stock); background: var(--stock); }
    .figure { position: relative; width: 62%; height: 70%; opacity: .35; overflow: hidden; }
    .figure i { position: absolute; left: 32%; top: 4%; width: 36%; aspect-ratio: 1; border-radius: 50%; background: var(--print-cream); }
    .figure u { position: absolute; left: 6%; right: 6%; bottom: 0; height: 46%; border-radius: 50% 50% 0 0; background: var(--print-cream); }
    .plate .blank { font-size: var(--fs-xs); font-weight: 700; opacity: .7; }
    .found .plate { background: var(--mustard); color: var(--mustard-ink); }
    .missed .plate { background: var(--red); color: var(--cream); }

    .hints { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; width: 100%; max-width: 120px; }
    .hints li {
      padding: 0 var(--space-1); border-radius: var(--radius-sm); background: rgb(0 0 0 / .35); color: var(--print-cream);
      font-size: var(--fs-xs); line-height: 1.25; overflow-wrap: anywhere;
    }
    /* "33.1 pts · 10.2 reb · 4.2 ast" breaks between its parts, never inside one. */
    .hints .part { display: inline-block; white-space: nowrap; }

    .count { margin: 0; text-align: center; font-weight: 700; color: var(--muted); }
    .note { margin: 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--surface); border-left: 4px solid var(--red); }
    .note .opened { color: var(--muted); font-weight: 700; }
    .next-hint { margin: 0; text-align: center; font-size: var(--fs-sm); color: var(--muted); }

    .misses { list-style: none; margin: 0; padding: 0; display: grid; }
    .misses li { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-1) 0; border-bottom: 1px dashed var(--miss-line); }
    .misses app-avatar { --size: 26px; }
    .misses s { flex: 1; min-width: 0; font-weight: 700; text-decoration-color: var(--bad); text-decoration-thickness: 2px; overflow-wrap: anywhere; }

    @media (max-width: 420px) {
      .shelf > li { flex-basis: calc((100% - var(--space-2)) / 2); }
    }
  `,
})
export class TrophyRoom {
  /** From the address: a past or practice puzzle's id; absent for today's. */
  readonly puzzleId = input<string>();
  /** From the route's data: "nfl", "mlb" or "nhl" on those editions' addresses. */
  readonly league = input<League>();

  private readonly store = inject(GameStore);

  protected readonly state = computed(() => this.store.state() as GameState<TrophyPayload, TrophyClues, TrophyFeedback, TrophyAnswer> | null);
  protected readonly spots = computed(() => {
    const s = this.state();
    return s ? shelf(s.payload, s.clues, s.guesses, s.answer) : [];
  });
  protected readonly found = computed(() => this.spots().filter((s) => s.winner && !s.missed).length);
  protected readonly latest = computed(() => this.state()?.guesses.at(-1) ?? null);
  protected readonly misses = computed(() => (this.state()?.guesses ?? []).filter((g) => isMiss(g) && !isHint(g)).reverse());
  protected readonly isHint = isHint;
  protected readonly leagueName = computed(() => LEAGUE_NAMES[this.store.league()]);
  /** "2022–23 NBA awards"; an NFL or MLB season is one year, "2019 NFL awards". */
  protected readonly title = computed(() => {
    const p = this.state()?.payload;
    if (!p) return '';
    const league = this.store.league();
    return `${['nfl', 'mlb'].includes(league) ? p.season : seasonName(p.season)} ${LEAGUE_NAMES[league]} awards`;
  });
  /** The result card shows the season's top winner (the MVP or Hart) once the answer is in. */
  protected readonly resultImage = computed(() => this.state()?.answer?.winners[0]?.headshotUrl ?? null);
  /** The hint the latest miss opened, while the round is on. */
  protected readonly opened = computed(() => {
    const open = this.state()?.clues?.open ?? 0;
    return open > 0 ? HINT_NAMES[open - 1] : null;
  });
  protected readonly nextHint = computed(() => {
    const open = this.state()?.clues?.open ?? 0;
    return open < HINT_NAMES.length ? HINT_NAMES[open] : null;
  });
  protected readonly shelfNote = computed(() => {
    switch (this.store.league()) {
      case 'nfl': return 'The shelf holds the AP awards: MVP, Offensive and Defensive Player of the Year, the two Rookies of the Year and Comeback Player.';
      case 'mlb': return "The shelf holds each league's MVP, Cy Young and Rookie of the Year, marked AL and NL.";
      case 'nhl': return 'The shelf holds the Hart, Art Ross, Vezina, Norris, Calder and Conn Smythe trophies.';
      default: return 'The shelf holds MVP, Defensive Player, Rookie, Sixth Man, Most Improved and, since 2022–23, Clutch Player of the Year.';
    }
  });
  /** A trophy for each right name, a cross for each miss, a white square for a skip, in the order guessed. */
  protected readonly rows = computed(() => [(this.state()?.guesses ?? []).map((g) => (g.correct ? '🏆' : isHint(g) ? '⬜' : '✖️')).join('')]);

  constructor() {
    loadFromRoute(this.store, 'trophy-room', this.puzzleId, this.league);
    noticeOnMiss(this.store, this.state, (now, before) => {
      const open = now.clues?.open ?? 0;
      return open > (before.clues?.open ?? 0) ? `Each winner's ${HINT_NAMES[open - 1]} is open.` : null;
    });
  }

  protected hasHints(spot: ShelfSpot): boolean {
    return !!(spot.hint.team || spot.hint.position || spot.hint.line);
  }
}
