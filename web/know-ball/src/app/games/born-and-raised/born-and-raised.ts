import { Component, computed, effect, inject, input, signal, untracked, ChangeDetectionStrategy } from '@angular/core';
import { GameState, GuessRecord } from '../../core/game-api';
import { GameStore } from '../../core/game-store';
import { loadFromRoute } from '../../core/puzzle-route';
import { Avatar } from '../../shared/avatar/avatar';
import { GameShell } from '../../shared/game-shell/game-shell';
import { MAP_HEIGHT, MAP_WIDTH, US_STATES } from './us-map';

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

const STATE_NAMES = new Map(US_STATES.map((s) => [s.code, s.name]));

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
      answer: ended ?? (revealed ? { state: revealed.state, stateName: revealed.stateName, place: revealed.place } : null),
      points: mine.reduce((sum, g) => sum + (g.correct ? (g.feedback?.points ?? 0) : 0), 0),
    };
  });
}

/** "Akron, Ohio", or just "Ohio" when the town is not known or is the state's own name. */
export function placeName(answer: BornPlace): string {
  return answer.place && answer.place !== answer.stateName ? `${answer.place}, ${answer.stateName}` : answer.stateName;
}

/** One share mark per player: ● first try, ◐ second try, ○ missed. */
export function shareMarks(rounds: BornRound[]): string {
  return rounds.map((r) => (r.points >= 2 ? '●' : r.points === 1 ? '◐' : '○')).join('');
}

// A pin on cream for the result card, in place of a headshot: the answer is five players, not one.
const PIN = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#fbf5e2"/>' +
  '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" fill="#1f6f6b"/><circle cx="12" cy="10" r="2.6" fill="#e0a526"/></svg>',
);

/**
 * Born and Raised: five players, one at a time. Tap the state each was born in. A first-try hit scores 2 and a
 * second-try hit 1; a miss says how far off it is and which way to go. Six of ten wins the day.
 */
@Component({
  selector: 'app-born-and-raised',
  imports: [Avatar, GameShell],
  providers: [GameStore],
  template: `
    <app-game-shell
      name="Born and Raised" trim="var(--teal)" includeInactive practice
      [points]="points()" [winAt]="winAt" [marks]="marks()" [shareRows]="[share()]"
      [resultName]="placedLabel()" [resultImage]="pin"
    >
      <div help>
        <p>Five NBA players born in the United States, one at a time. Tap the state each one was born in, then press Guess.</p>
        <p>
          Right on the first try scores 2 points and on the second try 1. A miss tells you how many miles the middle of
          your state is from his birthplace and which way to go, and says so when your state borders the right one.
          After two misses the answer is shown and the next player comes up.
        </p>
        <p>The day is out of 10 points. Score {{ winAt }} or more to win and keep your streak going.</p>
        <p>Washington, D.C. counts as a state. The small states also have buttons under the map, and every state is in the list below it.</p>
      </div>

      @if (state(); as s) {
        @let rs = rounds();
        @let r = current();

        @if (r) {
          <article class="player" aria-live="polite">
            <app-avatar [src]="r.player.headshotUrl" [name]="r.player.name" />
            <div>
              <span class="kb-label">Player {{ r.index + 1 }} of {{ rs.length }} · {{ r.guesses.length ? 'last try' : '2 tries' }}</span>
              <strong>{{ r.player.name }}</strong>
              <small>{{ facts(r.player) }}</small>
            </div>
          </article>
        }

        @if (note(); as n) {
          <p class="note" [class.hit]="n.hit" [class.warm]="n.warm" role="status">{{ n.text }}</p>
        }

        <figure class="map" [class.busy]="store.busy()" [class.over]="!r">
          <svg [attr.viewBox]="viewBox" role="group" aria-label="Map of the United States">
            @for (st of states; track st.code) {
              <path
                [attr.d]="st.d" [class]="shade(st.code)"
                [attr.aria-label]="st.name" (click)="pick(st.code)"
              ><title>{{ st.name }}</title></path>
            }
            @if (!r) {
              @for (round of rs; track round.index) {
                @if (round.answer; as a) {
                  @if (labelOf(a.state); as at) {
                    <g class="tag" [attr.transform]="'translate(' + at.x + ' ' + at.y + ')'">
                      <circle r="13" /><text dy="5">{{ round.index + 1 }}</text>
                    </g>
                  }
                }
              }
            }
          </svg>
        </figure>

        @if (r) {
          <div class="small" role="group" aria-label="Small states">
            @for (code of smallStates; track code) {
              <button type="button" class="kb-tap chip" [class.on]="picked() === code" [disabled]="tried().has(code) || store.busy()" (click)="pick(code)">{{ code }}</button>
            }
          </div>

          <div class="pick">
            <label class="visually-hidden" for="bar-state">Choose a state</label>
            <select id="bar-state" [value]="picked() ?? ''" (change)="choose($event)" [disabled]="store.busy()">
              <option value="">Choose a state…</option>
              @for (st of byName; track st.code) {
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

    .note { margin: 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--surface); border-left: 4px solid var(--red); }
    .note.warm { border-left-color: var(--mustard); }
    .note.hit { border-left-color: var(--teal); }

    .map { margin: 0; padding: var(--space-1); border-radius: var(--radius-md); background: var(--surface); border: 2px solid var(--navy); }
    .map svg { display: block; width: 100%; height: auto; }
    .map path {
      fill: var(--tan); stroke: var(--surface); stroke-width: 1; stroke-linejoin: round; cursor: pointer;
      transition: fill var(--dur-fast) ease;
    }
    .map path:hover { fill: var(--miss-line); }
    .map path.picked { fill: var(--mustard); }
    .map path.tried { fill: var(--red); cursor: not-allowed; }
    .map path.answer { fill: var(--teal); }
    .map.busy path, .map.over path { pointer-events: none; }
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
    .card li.later { opacity: .6; }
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

  protected readonly store = inject(GameStore);

  protected readonly states = US_STATES;
  protected readonly byName = [...US_STATES].sort((a, b) => a.name.localeCompare(b.name));
  protected readonly smallStates = SMALL_STATES;
  protected readonly viewBox = `0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`;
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
    loadFromRoute(this.store, 'born-and-raised', this.puzzleId);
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
    return STATE_NAMES.get(code) ?? code;
  }

  protected labelOf(code: string): { x: number; y: number } | null {
    return US_STATES.find((s) => s.code === code) ?? null;
  }

  /** "PG · 2004–2026 · Kentucky". */
  protected facts(player: BornPlayer): string {
    const years = player.fromYear ? (player.toYear && player.toYear !== player.fromYear ? `${player.fromYear}–${player.toYear}` : `${player.fromYear}`) : null;
    return [player.position, years, player.college].filter(Boolean).join(' · ');
  }
}
