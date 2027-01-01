import { Component, computed, effect, inject, input, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { untilNow } from '../../core/career-years';
import { GameState, GuessRecord, League } from '../../core/game-api';
import { GameStore } from '../../core/game-store';
import { loadFromRoute } from '../../core/puzzle-route';
import { GameShell } from '../../shared/game-shell/game-shell';
import { mapLatLon, mapPoint } from '../born-and-raised/projection';
import { MAP_HEIGHT, MAP_WIDTH, US_STATES } from '../born-and-raised/us-map';

/** One venue to pin: what the card shows. */
export interface HomeFieldClue {
  name: string;
  teams: string[];
  from: number;
  /** Last season as home; absent while it still is. */
  to?: number | null;
}

export interface HomeFieldPayload {
  venues: HomeFieldClue[];
}

/** Where a venue stands, sent with its pin and for all five once the day is over. */
export interface HomeFieldPlace {
  name: string;
  city: string;
  /** Postal code, "CA". */
  state: string;
  latitude: number;
  longitude: number;
}

/** What a pin was told: how far off, the points, which way the venue was when it missed the top ring, and the answer. */
export interface HomeFieldFeedback {
  round: number;
  miles: number;
  points: number;
  direction?: string;
  answer: HomeFieldPlace;
}

export interface HomeFieldAnswer {
  venues: (HomeFieldPlace & { teams: string[]; from: number; to?: number | null })[];
}

/** One venue's round as the scorecard shows it. */
export interface HomeFieldRound {
  index: number;
  venue: HomeFieldClue;
  /** The pin dropped for it, once it has been. */
  guess: GuessRecord<HomeFieldFeedback> | null;
  /** Set once the round is over, or the day is. */
  answer: HomeFieldPlace | null;
  points: number;
}

export const ROUNDS = 5;
export const WIN_AT = 9;
/** Points for a pin within each distance, closest first, as the server scores them. */
export const RINGS: readonly { miles: number; points: number }[] = [
  { miles: 40, points: 3 },
  { miles: 120, points: 2 },
  { miles: 300, points: 1 },
];
/** How far an arrow key moves the pin, in map units; with Shift, four times as far. */
const NUDGE = 4;
/**
 * How much closer the map comes once a pin is placed. On a phone the whole country is under 340 pixels wide, so 40 miles is
 * about 5 of them; three times closer, a fingertip can hit it.
 */
export const ZOOM = 3;
/** A venue this close to the top of the map (Seattle) hangs its number below its dot, or a phone's larger marks would run off the edge. */
const TAG_ROOM = 80;

const STATE_NAMES = new Map(US_STATES.map((s) => [s.code, s.name]));

/** The rounds so far, each with its pin and, once over, where the venue stands. */
export function homeFieldRounds(payload: HomeFieldPayload, guesses: GuessRecord<HomeFieldFeedback>[], answer: HomeFieldAnswer | null): HomeFieldRound[] {
  return payload.venues.map((venue, index) => {
    const guess = guesses.find((g) => g.feedback?.round === index) ?? null;
    const revealed = answer?.venues[index];
    return {
      index,
      venue,
      guess,
      answer: guess?.feedback?.answer ?? (revealed ? { name: revealed.name, city: revealed.city, state: revealed.state, latitude: revealed.latitude, longitude: revealed.longitude } : null),
      points: guess?.feedback?.points ?? 0,
    };
  });
}

/** "Lakers, Clippers · 1960–1999", or "Rams, Chargers · 2020–now" for a venue still in use. */
export function venueFacts(venue: HomeFieldClue): string {
  const years = venue.to == null ? untilNow(venue.from) : venue.to === venue.from ? `${venue.from}` : `${venue.from}–${venue.to}`;
  return `${venue.teams.join(', ')} · ${years}`;
}

/** "Inglewood, California"; the capital is "Washington, D.C.". */
export function placeName(place: HomeFieldPlace): string {
  if (place.state === 'DC') return 'Washington, D.C.';
  return `${place.city}, ${STATE_NAMES.get(place.state) ?? place.state}`;
}

/** A pin as the server takes it: "40.81,-74.07", two decimals, under a mile. */
export function pinPlace(x: number, y: number): string {
  const { latitude, longitude } = mapLatLon(x, y);
  return `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
}

/** Where a saved pin ("40.81,-74.07") goes on the map; null for anything else. */
export function pinPoint(place: string | undefined): { x: number; y: number } | null {
  const [lat, lon] = (place ?? '').split(',').map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) && place?.includes(',') ? mapPoint(lat, lon) : null;
}

/** One share mark per venue: ● 3 points, ◐ 2, ◔ 1, ○ none. */
export function shareMarks(rounds: HomeFieldRound[]): string {
  return rounds.map((r) => (r.points >= 3 ? '●' : r.points === 2 ? '◐' : r.points === 1 ? '◔' : '○')).join('');
}

// A pennant-topped pin on cream for the result card, in place of a headshot: the answer is five venues, not one.
const PIN = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#fbf5e2"/>' +
  '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" fill="#b92d22"/><circle cx="12" cy="10" r="2.6" fill="#fbf5e2"/></svg>',
);

/**
 * Home Field: five arenas, stadiums and ballparks from one league, one at a time. Tap the map where each one stands (or
 * stood) and drop the pin. Within 40 miles scores 3, within 120 miles 2 and within 300 miles 1; nine of fifteen wins.
 */
@Component({
  selector: 'app-home-field',
  imports: [GameShell],
  providers: [GameStore],
  template: `
    <app-game-shell
      name="Home Field" trim="var(--red)" practice [leagues]="['nba', 'nfl', 'mlb', 'nhl']"
      [points]="points()" [winAt]="winAt" [marks]="marks()" [shareRows]="[share()]"
      [resultName]="pinnedLabel()" [resultImage]="pin"
    >
      <ng-template #help><div>
        <p>Five arenas, stadiums or ballparks from one league, one at a time. Each shows its name, the teams that played there and its years. Tap the map where it stands, or stood. The map moves in closer, so you can tap again to fine-tune, then press Drop pin.</p>
        <p>
          A pin within 40 miles scores 3 points, within 120 miles 2 and within 300 miles 1. Every pin shows where the
          venue really is and how far off you were, then the next one comes up. The day is out of 15 points. Score
          {{ winAt }} or more to win and keep your streak going.
        </p>
        <p>Only venues in the lower 48 states are in the game. On a keyboard, the arrow keys move the pin (hold Shift to move it farther) and Enter drops it.</p>
      </div></ng-template>

      @if (state(); as s) {
        @let rs = rounds();
        @let r = current();

        @if (r) {
          <article class="venue" aria-live="polite">
            <svg class="stands" viewBox="0 0 48 48" aria-hidden="true">
              <path d="M4 34c4-12 12-18 20-18s16 6 20 18" />
              <path d="M10 34c3-8 8-12 14-12s11 4 14 12" />
              <line x1="4" y1="38" x2="44" y2="38" />
            </svg>
            <div>
              <span class="kb-label">Venue {{ r.index + 1 }} of {{ rs.length }}</span>
              <strong>{{ r.venue.name }}</strong>
              <small>{{ facts(r.venue) }}</small>
            </div>
          </article>
        }

        <figure class="map" [class.busy]="store.busy()" [class.over]="!r" [style.--zoom]="zoomed() ? zoom : 1">
          <svg
            [attr.viewBox]="viewBox()" role="application" [attr.tabindex]="r ? 0 : -1"
            [attr.aria-label]="r ? 'Map of the United States. Tap to place your pin, or use the arrow keys.' : 'Map of the United States'"
            (keydown)="key($event)" (click)="tap($event)"
          >
            @for (st of states; track st.code) {
              <path [attr.d]="st.d" [attr.data-code]="st.code" [class.away]="st.code === 'AK' || st.code === 'HI'" />
            }
            @for (l of links(); track l.index) {
              <line class="link" [attr.x1]="l.x1" [attr.y1]="l.y1" [attr.x2]="l.x2" [attr.y2]="l.y2" aria-hidden="true" />
            }
            @for (g of mine(); track g.index) {
              <g class="mine" [attr.transform]="'translate(' + g.x + ' ' + g.y + ')'"><circle class="mark" r="6"><title>Your pin for {{ g.label }}</title></circle></g>
            }
            @for (p of pins(); track p.index) {
              <g class="pin" [attr.transform]="'translate(' + p.x + ' ' + p.y + ')'">
                <title>{{ p.label }}</title>
                <g class="mark"><g class="drop">
                  <line [attr.y2]="p.side * 16" />
                  <circle class="dot" r="4" />
                  <g class="tag" [attr.transform]="'translate(0 ' + p.side * 26 + ')'">
                    <circle r="12" /><text dy="5">{{ p.index + 1 }}</text>
                  </g>
                </g></g>
              </g>
            }
            @if (aim(); as a) {
              <g class="aim" [attr.transform]="'translate(' + a.x + ' ' + a.y + ')'" aria-hidden="true">
                <g class="mark"><circle r="9" /><line x1="-15" x2="15" /><line y1="-15" y2="15" /></g>
              </g>
            }
          </svg>
          @if (zoomed()) {
            <button type="button" class="kb-btn whole" (click)="zoomAt.set(null)">Whole map</button>
          }
        </figure>

        <!-- Under the map, so the map stays where the player's finger is from one venue to the next. -->
        @if (note(); as n) {
          <p class="note" [class.hit]="n.points >= 3" [class.warm]="n.points === 1 || n.points === 2" role="status">{{ n.text }}</p>
        }

        @if (r) {
          <div class="drop-row">
            <span class="where" aria-live="polite">{{ aimLabel() }}</span>
            <button type="button" class="kb-btn primary" [disabled]="!aim() || store.busy()" (click)="drop()">Drop pin</button>
          </div>
        }

        <ol class="card" aria-label="Scorecard">
          @for (round of rs; track round.index) {
            <li [class.now]="round === r" [class.later]="!round.answer && round !== r">
              <span class="num" aria-hidden="true">{{ round.index + 1 }}</span>
              <div class="who">
                <b>{{ round.venue.name }}</b>
                @if (round.answer; as a) {
                  <small>{{ placeName(a) }}{{ round.guess ? ' · ' + miles(round.guess.feedback?.miles) + ' off' : '' }}</small>
                } @else {
                  <small>{{ round.venue.teams.join(', ') }}</small>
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
    .venue {
      display: flex; align-items: center; gap: var(--space-3); padding: var(--space-2) var(--space-3); border: 2px solid var(--navy); border-radius: var(--radius-md);
      background: var(--surface); box-shadow: var(--card-lift);
    }
    .stands { flex: none; width: 52px; height: 52px; padding: var(--space-1); border-radius: var(--radius-sm); background: var(--red); }
    .stands path, .stands line { fill: none; stroke: var(--cream); stroke-width: 3; stroke-linecap: round; }
    .venue div { display: grid; min-width: 0; line-height: 1.2; }
    .venue strong { font: 400 var(--fs-lg)/1.15 var(--display); overflow-wrap: anywhere; }
    .venue small { color: var(--muted); font-size: var(--fs-sm); }

    .note { margin: 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--surface); border-left: 4px solid var(--red); }
    .note.warm { border-left-color: var(--mustard); }
    .note.hit { border-left-color: var(--teal); }

    /* Marks keep their size as the map zooms, and are drawn larger on a phone, where the map is small. */
    .mark { transform: scale(calc(var(--mark, 1) / var(--zoom, 1))); }
    @media (max-width: 480px) { .map { --mark: 1.8; } }
    .whole { position: absolute; top: var(--space-2); right: var(--space-2); }
    .map { position: relative; margin: 0; padding: var(--space-1); border-radius: var(--radius-md); background: var(--surface); border: 2px solid var(--navy); }
    .map svg { display: block; width: 100%; height: auto; cursor: crosshair; }
    .map svg:focus-visible { outline: 3px solid var(--mustard); outline-offset: 2px; }
    .map path { fill: var(--tan); stroke: var(--surface); stroke-width: 1; stroke-linejoin: round; vector-effect: non-scaling-stroke; }
    .map path.away { opacity: .45; cursor: not-allowed; }
    .map.busy svg, .map.over svg { pointer-events: none; }
    .link { stroke: var(--navy); stroke-width: 2.5; stroke-dasharray: 8 6; stroke-linecap: round; pointer-events: none; }
    .mine { fill: var(--mustard); stroke: var(--navy); stroke-width: 2.5; pointer-events: none; }
    .aim { pointer-events: none; }
    .aim circle { fill: rgb(224 165 38 / .35); stroke: var(--navy); stroke-width: 2.5; }
    .aim line { stroke: var(--navy); stroke-width: 2; }
    .pin { pointer-events: none; }
    .pin .drop { animation: hf-drop var(--dur-base) ease-out both; }
    .pin line { stroke: var(--navy); stroke-width: 2.5; }
    .pin .dot { fill: var(--red); stroke: var(--navy); stroke-width: 2; }
    @keyframes hf-drop { from { opacity: 0; transform: translateY(-12px); } }
    @media (prefers-reduced-motion: reduce) { .pin .drop { animation: none; } }
    .tag circle { fill: var(--navy); stroke: var(--surface); stroke-width: 2; }
    .tag text { fill: var(--cream); font: 400 var(--fs-sm)/1 var(--display); text-anchor: middle; pointer-events: none; }

    .drop-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-2); align-items: center; }
    .where { color: var(--muted); font-size: var(--fs-sm); }

    .card { list-style: none; margin: 0; padding: 0; display: grid; }
    .card li { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-1); border-bottom: 1px dashed var(--miss-line); }
    .card li.now { background: var(--surface-2); border-radius: var(--radius-sm); }
    .card li.later { color: var(--muted); }
    .num {
      flex: none; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--navy); color: var(--cream);
      font: 400 var(--fs-sm)/1 var(--display);
    }
    .card li.later .num { background: var(--muted); }
    .card .who { flex: 1; min-width: 0; display: grid; line-height: 1.2; }
    .card .who b { overflow-wrap: anywhere; }
    .card .who small { color: var(--muted); font-size: var(--fs-sm); }
    .pts { font-weight: 700; white-space: nowrap; color: var(--teal); }
    .pts.zero { color: var(--bad); }
  `,
})
export class HomeField {
  /** From the address: a past or practice puzzle's id; absent for today's. */
  readonly puzzleId = input<string>();
  /** The edition from the route: "nfl", "mlb" or "nhl", or none for the NBA. */
  readonly league = input<League>();

  protected readonly store = inject(GameStore);

  protected readonly states = US_STATES;
  protected readonly zoom = ZOOM;
  protected readonly winAt = WIN_AT;
  protected readonly pin = PIN;
  protected readonly placeName = placeName;

  protected readonly state = computed(() => this.store.state() as GameState<HomeFieldPayload, null, HomeFieldFeedback, HomeFieldAnswer> | null);
  protected readonly rounds = computed(() => {
    const s = this.state();
    return s ? homeFieldRounds(s.payload, s.guesses, s.answer) : [];
  });
  /** The venue being played; null once all five are over. */
  protected readonly current = computed(() => (this.state()?.status === 'playing' ? (this.rounds().find((r) => !r.answer) ?? null) : null));
  protected readonly points = computed(() => (this.state() ? this.rounds().reduce((sum, r) => sum + r.points, 0) : null));
  protected readonly marks = computed(() => this.rounds().map((r) => (!r.answer ? '' : r.points >= 3 ? 'hit' : r.points > 0 ? 'half' : 'miss')));
  protected readonly share = computed(() => shareMarks(this.rounds()));
  protected readonly pinnedLabel = computed(() => {
    const close = this.rounds().filter((r) => r.points > 0).length;
    return `${close} of ${this.rounds().length} on the map`;
  });

  /** The rounds whose pins show: all once the day is over; while it is on, the last venue's until this one's pin is aimed. */
  private readonly shown = computed(() => {
    const r = this.current();
    const rounds = this.rounds();
    if (!r) return rounds;
    return this.aim() ? [] : rounds.slice(Math.max(0, r.index - 1), r.index);
  });
  /** Where each shown venue really is. */
  protected readonly pins = computed(() =>
    this.shown().flatMap((round) => {
      if (!round.answer) return [];
      const at = mapPoint(round.answer.latitude, round.answer.longitude);
      return [{ index: round.index, x: at.x, y: at.y, side: at.y < TAG_ROOM ? 1 : -1, label: `${round.venue.name}: ${placeName(round.answer)}` }];
    }),
  );
  /** The player's own pins for the shown venues. */
  protected readonly mine = computed(() =>
    this.shown().flatMap((round) => {
      const at = pinPoint(round.guess?.place);
      return at ? [{ index: round.index, x: at.x, y: at.y, label: round.venue.name }] : [];
    }),
  );
  /** A dashed line from each shown pin to its venue: how far off it was. */
  protected readonly links = computed(() =>
    this.shown().flatMap((round) => {
      const from = pinPoint(round.guess?.place);
      if (!from || !round.answer) return [];
      const to = mapPoint(round.answer.latitude, round.answer.longitude);
      return [{ index: round.index, x1: from.x, y1: from.y, x2: to.x, y2: to.y }];
    }),
  );

  /** The pin being aimed for the venue now up, in map units; null until the map is tapped. */
  protected readonly aim = signal<{ x: number; y: number } | null>(null);
  protected readonly aimLabel = computed(() => (this.aim() ? 'Pin placed. Tap again to move it.' : 'Tap the map to place your pin.'));
  /** Where the map is zoomed in on, in map units; null for the whole country. */
  protected readonly zoomAt = signal<{ x: number; y: number } | null>(null);
  protected readonly zoomed = computed(() => this.zoomAt() !== null);
  /** The part of the map on screen. Zoomed in, it stays inside the map's edges. */
  private readonly view = computed(() => {
    const at = this.zoomAt();
    if (!at) return { x: 0, y: 0, width: MAP_WIDTH, height: MAP_HEIGHT };
    const [width, height] = [MAP_WIDTH / ZOOM, MAP_HEIGHT / ZOOM];
    return {
      x: Math.min(MAP_WIDTH - width, Math.max(0, at.x - width / 2)),
      y: Math.min(MAP_HEIGHT - height, Math.max(0, at.y - height / 2)),
      width, height,
    };
  });
  protected readonly viewBox = computed(() => {
    const v = this.view();
    return `${v.x} ${v.y} ${v.width} ${v.height}`;
  });

  /** What the last pin was told: where the venue is, how far off and the points. */
  protected readonly note = computed(() => {
    const last = this.state()?.guesses.at(-1);
    const f = last?.feedback;
    if (!last || !f) return null;
    const name = this.rounds()[f.round]?.venue.name ?? f.answer.name;
    const off = f.miles <= 1 ? 'right on it' : `${this.miles(f.miles)} off`;
    const verdict = f.points > 0 ? `+${f.points}` : 'no points';
    return { text: `${name} is in ${placeName(f.answer)} · ${off} · ${verdict}`, points: f.points };
  });

  constructor() {
    loadFromRoute(this.store, 'home-field', this.puzzleId, this.league);
    // A new puzzle, or the next venue, starts with no pin aimed.
    const round = computed(() => `${this.state()?.puzzleId}:${this.current()?.index}`);
    effect(() => {
      round();
      untracked(() => {
        this.aim.set(null);
        this.zoomAt.set(null);
      });
    });
  }

  /**
   * A tap on the map: the pin goes where the tap landed, on land or just off a coast, where a venue by the water can be.
   * Alaska and Hawaii, drawn in boxes away from where they are, have no venue.
   */
  protected tap(event: MouseEvent): void {
    const code = (event.target as Element).getAttribute('data-code');
    if (!this.current() || this.store.busy() || code === 'AK' || code === 'HI') return;
    const svg = (event.target as Element).closest('svg');
    if (!svg) return;
    const box = svg.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const round = (n: number) => Math.round(n * 10) / 10;
    const view = this.view();
    const at = {
      x: round(view.x + ((event.clientX - box.left) / box.width) * view.width),
      y: round(view.y + ((event.clientY - box.top) / box.height) * view.height),
    };
    // The first tap for a venue brings the map in closer; later ones only move the pin, so the map holds still under them.
    if (!this.aim()) this.zoomAt.set(at);
    this.aim.set(at);
  }

  /** Arrow keys move the pin, from the middle of the map at first; Enter or Space drops it. */
  protected key(event: KeyboardEvent): void {
    if (!this.current() || this.store.busy()) return;
    if (event.key === 'Enter' || event.key === ' ') {
      if (this.aim()) {
        event.preventDefault();
        this.drop();
      }
      return;
    }
    const step = NUDGE * (event.shiftKey ? 4 : 1);
    const move: Record<string, [number, number]> = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] };
    const by = move[event.key];
    if (!by) return;
    event.preventDefault();
    const from = this.aim() ?? { x: 560, y: 260 };
    const at = { x: Math.min(MAP_WIDTH, Math.max(0, from.x + by[0])), y: Math.min(MAP_HEIGHT, Math.max(0, from.y + by[1])) };
    this.aim.set(at);
    // Zoomed in, the map follows the pin.
    if (this.zoomed()) this.zoomAt.set(at);
  }

  protected drop(): void {
    const at = this.aim();
    if (!at || !this.current()) return;
    this.store.guessPlace(pinPlace(at.x, at.y));
  }

  protected facts(venue: HomeFieldClue): string {
    return venueFacts(venue);
  }

  protected miles(miles: number | undefined): string {
    const n = miles ?? 0;
    return `${n.toLocaleString('en-US')} ${n === 1 ? 'mile' : 'miles'}`;
  }
}
