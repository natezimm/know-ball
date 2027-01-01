import { Component, computed, effect, inject, input, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { careerYears } from '../../core/career-years';
import { GameState, GuessRecord, League } from '../../core/game-api';
import { GameStore } from '../../core/game-store';
import { loadFromRoute } from '../../core/puzzle-route';
import { Avatar } from '../../shared/avatar/avatar';
import { GameShell } from '../../shared/game-shell/game-shell';
import { NA_MAP_HEIGHT, NA_MAP_WIDTH, NA_PLACES } from './na-map';
import { NA_UNITS_PER_MILE, UNITS_PER_MILE, compassStep, mapPoint, naMapPoint } from './projection';
import { MAP_HEIGHT, MAP_WIDTH, MapState, US_STATES } from './us-map';

/** One player to place: what the card shows. */
export interface BornPlayer {
  playerId: number;
  name: string;
  headshotUrl: string | null;
  position: string | null;
  fromYear: number | null;
  toYear: number | null;
  college: string | null;
}

export interface BornPayload {
  players: BornPlayer[];
}

/** Where a player was born, sent with the guess that ends his round and for all five once the day is over. */
export interface BornPlace {
  state: string;
  stateName: string;
  place: string | null;
  /** The town's point, for its pin on the map; absent from puzzles saved before pins. */
  latitude?: number;
  longitude?: number;
}

/** What a tap was told: points for a hit; for a miss how far and which way, and whether it borders the right state. */
export interface BornFeedback {
  round: number;
  state: string;
  points?: number;
  miles?: number;
  direction?: string;
  nextDoor?: boolean;
  answer?: BornPlace;
}

export interface BornAnswer {
  players: (BornPlace & { playerId: number; name: string })[];
}

/** One player's round as the scorecard shows it. */
export interface BornRound {
  index: number;
  player: BornPlayer;
  guesses: GuessRecord<BornFeedback>[];
  /** Set once the round is over. */
  answer: BornPlace | null;
  points: number;
}

export const ROUNDS = 5;
export const WIN_AT = 6;

/** The small states, which are hard to hit on a phone map, as buttons under it. */
export const SMALL_STATES = ['VT', 'NH', 'MA', 'RI', 'CT', 'NJ', 'DE', 'MD', 'DC'];

/** One edition's map: the places to tap, how a birthplace lands on it, and the words for its places. */
export interface BornMap {
  places: readonly MapState[];
  width: number;
  height: number;
  point: (latitude: number, longitude: number) => { x: number; y: number };
  unitsPerMile: number;
  /** Places too small to tap on a phone, as buttons under the map. */
  small: readonly string[];
  /** Places drawn in boxes away from where they are, whose heading would point off the map. */
  boxed: readonly string[];
  /** "state", or "province or state". */
  word: string;
  label: string;
}

/** The NBA, NFL and MLB editions' map of the fifty states and DC. */
export const US_MAP: BornMap = {
  places: US_STATES, width: MAP_WIDTH, height: MAP_HEIGHT, point: mapPoint, unitsPerMile: UNITS_PER_MILE,
  small: SMALL_STATES, boxed: ['AK', 'HI'], word: 'state', label: 'Map of the United States',
};

/** The NHL edition's map: Canada's provinces and territories beside the states. */
export const NA_MAP: BornMap = {
  places: NA_PLACES, width: NA_MAP_WIDTH, height: NA_MAP_HEIGHT, point: naMapPoint, unitsPerMile: NA_UNITS_PER_MILE,
  small: ['PE', 'NS', 'NB', ...SMALL_STATES], boxed: [], word: 'province or state', label: 'Map of Canada and the United States',
};

export function mapFor(league: League | undefined): BornMap {
  return league === 'nhl' ? NA_MAP : US_MAP;
}

/** The rounds so far, each with its guesses and, once over, where he was born. */
export function bornRounds(payload: BornPayload, guesses: GuessRecord<BornFeedback>[], answer: BornAnswer | null): BornRound[] {
  return payload.players.map((player, index) => {
    const mine = guesses.filter((g) => g.feedback?.round === index);
    const ended = mine.find((g) => g.feedback?.answer)?.feedback?.answer ?? null;
    const revealed = answer?.players[index];
    return {
      index,
      player,
      guesses: mine,
      answer: ended ?? (revealed ? { state: revealed.state, stateName: revealed.stateName, place: revealed.place, latitude: revealed.latitude, longitude: revealed.longitude } : null),
      points: mine.reduce((sum, g) => sum + (g.correct ? (g.feedback?.points ?? 0) : 0), 0),
    };
  });
}

/** "Akron, Ohio", or just "Ohio" when the town is not known or is the state's own name; the capital is "Washington, D.C.". */
export function placeName(answer: BornPlace): string {
  if (answer.state === 'DC') return 'Washington, D.C.';
  return answer.place && answer.place !== answer.stateName ? `${answer.place}, ${answer.stateName}` : answer.stateName;
}

/** One share mark per player: ● first try, ◐ second try, ○ missed. */
/** Where a birthplace goes on the map: its town when the point is known, else its state's middle. */
export function pinPoint(answer: BornPlace, map: BornMap = US_MAP): { x: number; y: number } | null {
  if (answer.latitude != null && answer.longitude != null) return map.point(answer.latitude, answer.longitude);
  const state = map.places.find((s) => s.code === answer.state);
  return state ? { x: state.x, y: state.y } : null;
}

/** The shortest and longest a miss's arrow is drawn, in map units, so a near miss still shows and a far one stays on the map. */
const ARROW_MIN = 36;
const ARROW_MAX = 260;

/**
 * A miss drawn on the map: from the middle of the guessed state, the way the server said to go, as long as the miles
 * it said. It shows no more than the note does.
 */
export function missArrow(guess: GuessRecord<BornFeedback>, map: BornMap = US_MAP): { x1: number; y1: number; x2: number; y2: number } | null {
  // On the US map Alaska and Hawaii are drawn in boxes away from where they are, so a heading from them would point off the map.
  if (map.boxed.includes(guess.place ?? '')) return null;
  const from = map.places.find((s) => s.code === guess.place);
  const step = compassStep(guess.feedback?.direction);
  if (!from || !step || guess.correct || guess.feedback?.miles == null) return null;
  const length = Math.min(ARROW_MAX, Math.max(ARROW_MIN, guess.feedback.miles * map.unitsPerMile));
  const round = (n: number) => Math.round(n * 10) / 10;
  return { x1: from.x, y1: from.y, x2: round(from.x + step[0] * length), y2: round(from.y + step[1] * length) };
}

export function shareMarks(rounds: BornRound[]): string {
  return rounds.map((r) => (r.points >= 2 ? '●' : r.points === 1 ? '◐' : '○')).join('');
}

// A pin on cream for the result card, in place of a headshot: the answer is five players, not one.
const PIN = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#fbf5e2"/>' +
  '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" fill="#1f6f6b"/><circle cx="12" cy="10" r="2.6" fill="#e0a526"/></svg>',
);

/**
 * Born and Raised: five players, one at a time. Tap the state (in the NHL edition, the province or state) each was born in. A first-try hit scores 2 and a
 * second-try hit 1; a miss says how far off it is and which way to go. Six of ten wins the day.
 */
@Component({
  selector: 'app-born-and-raised',
  imports: [Avatar, GameShell],
  providers: [GameStore],
  template: `
    <app-game-shell
      name="Born and Raised" trim="var(--teal)" includeInactive practice [leagues]="['nba', 'nfl', 'mlb', 'nhl']"
      [points]="points()" [winAt]="winAt" [marks]="marks()" [shareRows]="[share()]"
      [resultName]="placedLabel()" [resultImage]="pin"
    >
      <ng-template #help><div>
        @if (hockey()) {
          <p>Five NHL players, all born in Canada or the United States, one at a time. Tap the province or state each one was born in, then press Guess.</p>
        } @else {
          <p>Five players from one league, all born in the United States, one at a time. Tap the state each one was born in, then press Guess.</p>
        }
        <p>
          Right on the first try scores 2 points and on the second try 1. A miss tells you how many miles the middle of
          your {{ map().word }} is from his birthplace and which way to go, and says so when it borders the right one.
          The arrow on the map points the way, and the farther off you are, the longer it is. After two misses the
          answer is shown, with a pin on the town he was born in, and the next player comes up.
        </p>
        <p>The day is out of 10 points. Score {{ winAt }} or more to win and keep your streak going.</p>
        @if (hockey()) {
          <p>Washington, D.C. counts as a state. The small provinces and states also have buttons under the map, and every one is in the list below it.</p>
        } @else {
          <p>Washington, D.C. counts as a state. The small states also have buttons under the map, and every state is in the list below it.</p>
        }
      </div></ng-template>

      @if (state(); as s) {
        @let rs = rounds();
        @let r = current();

        @if (r) {
          <article class="player" aria-live="polite">
            <app-avatar [src]="r.player.headshotUrl" [name]="r.player.name" />
            <div>
              <span class="kb-label">Player {{ r.index + 1 }} of {{ rs.length }} · {{ r.guesses.length ? '1 try' : '2 tries' }}</span>
              <strong>{{ r.player.name }}</strong>
              <small>{{ facts(r.player) }}</small>
            </div>
          </article>
        }

        <figure class="map" [class.busy]="store.busy()" [class.over]="!r">
          <svg [attr.viewBox]="viewBox()" role="group" [attr.aria-label]="map().label">
            @for (st of map().places; track st.code) {
              <path
                [attr.d]="st.d" [class]="shade(st.code)"
                [attr.aria-label]="st.name" (click)="pick(st.code)"
              ><title>{{ st.name }}</title></path>
            }
            <defs>
              <marker id="bar-head" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
                <polygon points="0,0 10,5 0,10" />
              </marker>
            </defs>
            @if (arrow(); as a) {
              <g class="arrow" aria-hidden="true">
                <circle [attr.cx]="a.x1" [attr.cy]="a.y1" r="5" />
                <line [attr.x1]="a.x1" [attr.y1]="a.y1" [attr.x2]="a.x2" [attr.y2]="a.y2" marker-end="url(#bar-head)" />
              </g>
            }
            @for (p of pins(); track p.index) {
              <g class="pin" [attr.transform]="'translate(' + p.x + ' ' + p.y + ')'">
                <title>{{ p.label }}</title>
                <g class="mark">
                  <g class="drop">
                    <line y2="-16" />
                    <circle class="dot" r="4" />
                    <g class="tag" transform="translate(0 -26)">
                      <circle r="12" /><text dy="5">{{ p.index + 1 }}</text>
                    </g>
                  </g>
                </g>
              </g>
            }
          </svg>
        </figure>

        <!-- Under the map and always there, so a result moves neither the map nor the buttons as the player taps again. -->
        <p class="note" [class.hit]="note()?.hit" [class.warm]="note()?.warm" [class.prompt]="!note()" role="status">{{ note()?.text ?? 'Tap a ' + map().word + ', then press Guess.' }}</p>

        @if (r) {
          <div class="small" role="group" [attr.aria-label]="hockey() ? 'Small provinces and states' : 'Small states'">
            @for (code of map().small; track code) {
              <button type="button" class="kb-tap chip" [class.on]="picked() === code" [disabled]="tried().has(code) || store.busy()" (click)="pick(code)">{{ code }}</button>
            }
          </div>

          <div class="pick">
            <label class="visually-hidden" for="bar-state">Choose a {{ map().word }}</label>
            <select id="bar-state" [value]="picked() ?? ''" (change)="choose($event)" [disabled]="store.busy()">
              <option value="">Choose a {{ map().word }}…</option>
              @for (st of byName(); track st.code) {
                <option [value]="st.code" [disabled]="tried().has(st.code)">{{ st.name }}</option>
              }
            </select>
            <button type="button" class="kb-btn primary" [disabled]="!picked() || store.busy()" (click)="guess()">
              {{ picked() ? 'Guess ' + nameOf(picked()!) : 'Guess' }}
            </button>
          </div>
        }

        <ol class="card" aria-label="Scorecard">
          @for (round of rs; track round.index) {
            <li [class.now]="round === r" [class.later]="!round.answer && round !== r">
              <app-avatar [src]="round.player.headshotUrl" [name]="round.player.name" />
              <div class="who">
                <b>{{ round.player.name }}</b>
                @if (round.answer; as a) {
                  <small>{{ placeName(a) }}</small>
                } @else if (round.guesses.length) {
                  <small>Not {{ round.guesses[0].name }}</small>
                }
              </div>
              <span class="pts" [class.zero]="round.answer && !round.points">
                @if (round.answer) { {{ round.points }} {{ round.points === 1 ? 'pt' : 'pts' }} } @else { – }
              </span>
            </li>
          }
        </ol>
      }
    </app-game-shell>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .player {
      display: flex; align-items: center; gap: var(--space-3); padding: var(--space-2) var(--space-3); border: 2px solid var(--navy); border-radius: var(--radius-md);
      background: var(--surface); box-shadow: var(--card-lift);
    }
    .player app-avatar { --size: 60px; }
    .player div { display: grid; min-width: 0; line-height: 1.2; }
    .player strong { font: 400 var(--fs-lg)/1.15 var(--display); overflow-wrap: anywhere; }
    .player small { color: var(--muted); font-size: var(--fs-sm); }

    /* Room for two lines from the start, which is what a miss takes on a phone. */
    .note { display: grid; align-content: center; min-height: calc(2lh + 2 * var(--space-2)); margin: 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--surface); border-left: 4px solid var(--red); }
    .note.warm { border-left-color: var(--mustard); }
    @media (max-width: 359px) { .note { min-height: calc(3lh + 2 * var(--space-2)); } }
    .note.prompt { border-left-color: var(--miss-line); color: var(--muted); }
    .note.hit { border-left-color: var(--teal); }

    .map { margin: 0; padding: var(--space-1); border-radius: var(--radius-md); background: var(--surface); border: 2px solid var(--navy); }
    /* A pin near the top edge may stand above the map; the sides stay clipped, since Alaska's islands run past the edge. */
    .map svg { display: block; width: 100%; height: auto; overflow: visible; clip-path: inset(-60px 0 0); }
    .map path {
      fill: var(--tan); stroke: var(--surface); stroke-width: 1; stroke-linejoin: round; cursor: pointer;
      transition: fill var(--dur-fast) ease;
    }
    .map path:hover { fill: var(--miss-line); }
    .map path.picked { fill: var(--mustard); }
    .map path.tried { fill: var(--red); cursor: not-allowed; }
    .map path.answer { fill: var(--teal); }
    .map.busy path, .map.over path { pointer-events: none; }
    .pin { pointer-events: none; }
    /* Drawn larger on a phone, where the map is small, so the number on a pin can be read. */
    @media (max-width: 480px) { .pin .mark { transform: scale(1.8); } }
    .pin .drop { animation: bar-drop var(--dur-base) ease-out both; }
    .pin line { stroke: var(--navy); stroke-width: 2.5; }
    .pin .dot { fill: var(--mustard); stroke: var(--navy); stroke-width: 2; }
    .arrow { pointer-events: none; color: var(--navy); }
    .arrow circle { fill: var(--navy); }
    .arrow line { stroke: var(--navy); stroke-width: 4; stroke-linecap: round; stroke-dasharray: 10 7; }
    #bar-head polygon { fill: var(--navy); }
    @keyframes bar-drop { from { opacity: 0; transform: translateY(-12px); } }
    @media (prefers-reduced-motion: reduce) { .pin .drop { animation: none; } }
    .tag circle { fill: var(--navy); stroke: var(--surface); stroke-width: 2; }
    .tag text { fill: var(--cream); font: 400 var(--fs-sm)/1 var(--display); text-anchor: middle; pointer-events: none; }

    .small { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .chip {
      min-width: 40px; padding: var(--space-1) var(--space-2); border: 2px solid var(--navy); border-radius: var(--radius-pill); background: var(--surface);
      color: var(--navy); font: 700 var(--fs-xs)/1.2 var(--font); letter-spacing: .06em; cursor: pointer;
    }
    .chip.on { background: var(--mustard); color: var(--mustard-ink); }
    .chip:disabled { background: var(--red); color: var(--cream); opacity: .7; cursor: not-allowed; }

    .pick { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-2); align-items: center; }
    .pick select {
      min-width: 0; min-height: 44px; padding: var(--space-1) var(--space-2); border: 2px solid var(--navy); border-radius: var(--radius-sm);
      background: var(--surface); color: var(--text); font: inherit;
    }

    .card { list-style: none; margin: 0; padding: 0; display: grid; }
    .card li { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-1); border-bottom: 1px dashed var(--miss-line); }
    .card li.now { background: var(--surface-2); border-radius: var(--radius-sm); }
    /* Players still to come read quieter without fading below a readable contrast: muted ink and a grey headshot. */
    .card li.later { color: var(--muted); }
    .card li.later app-avatar { color: var(--muted); border-color: var(--muted); filter: grayscale(1); }
    .card app-avatar { --size: 32px; }
    .card .who { flex: 1; min-width: 0; display: grid; line-height: 1.2; }
    .card .who b { overflow-wrap: anywhere; }
    .card .who small { color: var(--muted); font-size: var(--fs-sm); }
    .pts { font-weight: 700; white-space: nowrap; color: var(--teal); }
    .pts.zero { color: var(--bad); }
  `,
})
export class BornAndRaised {
  /** From the address: a past or practice puzzle's id; absent for today's. */
  readonly puzzleId = input<string>();
  /** The edition from the route: "nfl", "mlb" or "nhl", or none for the NBA. */
  readonly league = input<League>();

  protected readonly store = inject(GameStore);

  /** The NHL edition plays on a map of Canada and the US; the others on the US map. */
  protected readonly hockey = computed(() => this.store.league() === 'nhl');
  protected readonly map = computed(() => mapFor(this.store.league()));
  protected readonly byName = computed(() => [...this.map().places].sort((a, b) => a.name.localeCompare(b.name)));
  protected readonly viewBox = computed(() => `0 0 ${this.map().width} ${this.map().height}`);
  protected readonly winAt = WIN_AT;
  protected readonly pin = PIN;
  protected readonly placeName = placeName;

  protected readonly state = computed(() => this.store.state() as GameState<BornPayload, null, BornFeedback, BornAnswer> | null);
  protected readonly rounds = computed(() => {
    const s = this.state();
    return s ? bornRounds(s.payload, s.guesses, s.answer) : [];
  });
  /** The round being played; null once all five are over. */
  protected readonly current = computed(() => (this.state()?.status === 'playing' ? (this.rounds().find((r) => !r.answer) ?? null) : null));
  protected readonly points = computed(() => (this.state() ? this.rounds().reduce((sum, r) => sum + r.points, 0) : null));
  protected readonly marks = computed(() => this.rounds().map((r) => (!r.answer ? '' : r.points >= 2 ? 'hit' : r.points === 1 ? 'half' : 'miss')));
  protected readonly share = computed(() => shareMarks(this.rounds()));
  protected readonly placedLabel = computed(() => {
    const placed = this.rounds().filter((r) => r.points > 0).length;
    return `${placed} of ${this.rounds().length} placed`;
  });
  /**
   * Pins on the map: each birthplace once the day is over, and while it is on, the last player's until this player's
   * first try, as his state stays lit.
   */
  protected readonly pins = computed(() => {
    const r = this.current();
    const rounds = this.rounds();
    const shown = !r ? rounds : r.guesses.length ? [] : rounds.slice(Math.max(0, r.index - 1), r.index);
    return shown.flatMap((round) => {
      const at = round.answer && pinPoint(round.answer, this.map());
      return at ? [{ index: round.index, x: at.x, y: at.y, label: `${round.player.name}: ${placeName(round.answer!)}` }] : [];
    });
  });
  /** The miss to draw for the player now up: his first try, until his second. */
  protected readonly arrow = computed(() => {
    const miss = this.current()?.guesses[0];
    return miss ? missArrow(miss, this.map()) : null;
  });
  /** States already tried for this player. */
  protected readonly tried = computed(() => new Set((this.current()?.guesses ?? []).map((g) => g.place ?? '')));
  protected readonly picked = signal<string | null>(null);

  /** What the last tap was told: a miss's distance for this player, or how the last player's round ended. */
  protected readonly note = computed(() => {
    const last = this.state()?.guesses.at(-1);
    const f = last?.feedback;
    if (!last || !f) return null;
    const player = this.rounds()[f.round]?.player.name ?? 'He';
    if (f.answer) {
      const where = placeName(f.answer);
      if (last.correct) return { text: `${player} was born in ${where} · +${f.points ?? 0}`, hit: true, warm: false };
      return { text: `Not ${last.name}. ${player} was born in ${where} · no points`, hit: false, warm: false };
    }
    const off = `${(f.miles ?? 0).toLocaleString('en-US')} miles off`;
    return { text: `Not ${last.name}${f.nextDoor ? ', but next door' : ''} · ${off}, go ${f.direction} · one more try`, hit: false, warm: !!f.nextDoor };
  });

  constructor() {
    loadFromRoute(this.store, 'born-and-raised', this.puzzleId, this.league);
    // A new puzzle starts with nothing picked.
    const puzzle = computed(() => this.state()?.puzzleId);
    effect(() => {
      puzzle();
      untracked(() => this.picked.set(null));
    });
  }

  protected pick(code: string): void {
    if (!this.current() || this.tried().has(code) || this.store.busy()) return;
    this.picked.set(code);
  }

  protected choose(event: Event): void {
    const code = (event.target as HTMLSelectElement).value;
    this.picked.set(code || null);
  }

  protected guess(): void {
    const code = this.picked();
    if (!code) return;
    // Cleared as the guess goes, so a state picked while it is on its way is kept for the next try.
    this.picked.set(null);
    this.store.guessPlace(code);
  }

  protected shade(code: string): string {
    const r = this.current();
    if (!r) return this.rounds().some((round) => round.answer?.state === code) ? 'answer' : '';
    if (this.tried().has(code)) return 'tried';
    if (this.picked() === code) return 'picked';
    // The last player's state stays lit until this player's first try.
    const previous = this.rounds()[r.index - 1];
    return !r.guesses.length && previous?.answer?.state === code ? 'answer' : '';
  }

  protected nameOf(code: string): string {
    return this.map().places.find((s) => s.code === code)?.name ?? code;
  }

  protected facts(player: BornPlayer): string {
    const s = this.state();
    return playerFacts(player, s?.league ?? 'nba', s?.date ?? null);
  }
}

/**
 * "PG · 2004–2024 · College: Kentucky". The college is labelled: on a map game a bare "Indiana" or "California" reads as
 * a birth state, a hint the round never meant to give.
 */
export function playerFacts(player: BornPlayer, league: League = 'nba', day: string | null = null): string {
  const years = careerYears(player.fromYear, player.toYear, league, day);
  // Many big leaguers were drafted out of high school, and that is the school on their record.
  const school = player.college && `${/\bHS\b/.test(player.college) ? 'High school' : 'College'}: ${player.college}`;
  return [player.position, years, school].filter(Boolean).join(' · ');
}
