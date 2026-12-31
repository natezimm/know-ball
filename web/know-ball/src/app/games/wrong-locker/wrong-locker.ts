import { Component, computed, inject, input, ChangeDetectionStrategy } from '@angular/core';
import { GameState, GuessRecord, LEAGUE_NAMES, League, isMiss } from '../../core/game-api';
import { GameStore } from '../../core/game-store';
import { noticeOnMiss } from '../../core/miss-notice';
import { loadFromRoute } from '../../core/puzzle-route';
import { Avatar } from '../../shared/avatar/avatar';
import { GameShell } from '../../shared/game-shell/game-shell';

export interface LockerPlayer {
  id: number;
  name: string;
  headshotUrl: string | null;
}

/** Five rooms, each with four players in the order they stand. */
export interface LockerPayload {
  rounds: { players: LockerPlayer[] }[];
}

/** A right tap names the link; a wrong one in a room hints at the kind of link. Neither for a player outside the rooms. */
export type LockerFeedback = { round: number; link: string; logo?: string | null } | { round: number; hint: string } | Record<string, never>;

/** Sent once the game is over: each room's odd one out and what the other three share. */
export interface LockerAnswer {
  rounds: { odd: LockerPlayer; link: string; logo?: string | null }[];
}

/** One room as the board shows it. */
export interface LockerRoom {
  index: number;
  players: LockerPlayer[];
  /** The odd one out, once found or once the game is over. */
  odd: LockerPlayer | null;
  /** Found by a tap, rather than shown after a loss. */
  found: boolean;
  /** What the other three share, once known. */
  link: string | null;
  /** For a team link, the team's logo. */
  logo: string | null;
  /** Players tapped wrongly in this room. */
  wrong: Set<number>;
  /** The latest hint a wrong tap gave in this room. */
  hint: string | null;
}

const roundOf = (g: GuessRecord) => (g.feedback as { round?: number } | null)?.round;

/** Works out each room from the taps so far and, once the game is over, the answer. */
export function lockerRooms(payload: LockerPayload, guesses: GuessRecord[], answer: LockerAnswer | null): LockerRoom[] {
  return payload.rounds.map((round, index): LockerRoom => {
    const mine = guesses.filter((g) => roundOf(g) === index);
    const right = mine.find((g) => g.correct);
    const wrong = mine.filter((g) => !g.correct);
    const revealed = answer?.rounds[index] ?? null;
    const odd = right ? round.players.find((p) => p.id === right.playerId) ?? null : revealed?.odd ?? null;
    return {
      index,
      players: round.players,
      odd,
      found: !!right,
      link: (right?.feedback as { link?: string } | null)?.link ?? revealed?.link ?? null,
      logo: (right?.feedback as { logo?: string | null } | null)?.logo ?? revealed?.logo ?? null,
      wrong: new Set(wrong.map((g) => g.playerId)),
      hint: (wrong.at(-1)?.feedback as { hint?: string } | null)?.hint ?? null,
    };
  });
}

/** The share line: a filled dot for a room cleared on the first tap, a half dot after a wrong tap, an empty one for a room not cleared. */
/**
 * The team in a team-season link ("All three played for the 2015–16 Golden State Warriors."), so a logo that will not
 * load falls back to the team's initials rather than the sentence's.
 */
export function teamOf(link: string | null): string {
  return /played for the (?:\d{4}(?:[–-]\d{2})? )?(.+?)\.?$/u.exec(link ?? '')?.[1] ?? '';
}

export function shareMarks(rooms: LockerRoom[]): string {
  return rooms.map((r) => (!r.found ? '○' : r.wrong.size ? '◐' : '●')).join(' ');
}

/**
 * Wrong Locker: five locker rooms of four players. In each, three share something (a school, a draft class, a team in
 * one season or an award) and one does not belong. Tap him to clear the room. Three wrong taps over the day lose.
 */
@Component({
  selector: 'app-wrong-locker',
  imports: [Avatar, GameShell],
  providers: [GameStore],
  template: `
    <app-game-shell
      name="Wrong Locker" trim="var(--teal)" limitsMisses taps includeInactive practice [leagues]="['nba', 'nfl', 'mlb', 'nhl']"
      [shareRows]="share()" resultName="Wrong Locker" [resultArt]="false" [verdictText]="verdict()"
    >
      <ng-template #help><div>
        <p>
          Each locker room has four {{ leagueName() }} players. Three of them share something, and one does
          not belong. Tap the one who is in the wrong locker.
        </p>
        <p>
          What the three share is one of these: they went to the same school, came out of the same draft class, were
          teammates in one season, or won the same award. Only one player in each room can be the odd one out.
        </p>
        <p>
          Finding him clears the room and shows what the other three share. A wrong tap is a miss and tells you what kind
          of link to look for. Clear all five rooms before your third miss.
        </p>
      </div></ng-template>

      @if (state()?.answer) {
        <span answer class="kb-result-detail">{{ cleared() }} of {{ rooms().length }} rooms cleared</span>
      }

      @if (state(); as s) {
        @if (current(); as room) {
          <section class="room" [attr.aria-label]="'Room ' + (room.index + 1) + ' of ' + rooms().length">
            <header class="sign">
              <span class="kb-label">Room {{ room.index + 1 }} of {{ rooms().length }}</span>
              <ol class="pips" aria-hidden="true">
                @for (r of rooms(); track r.index) {
                  <li [class.done]="r.found" [class.here]="r.index === room.index"></li>
                }
              </ol>
            </header>
            <p class="ask">Who's in the wrong locker?</p>
            <ul class="lockers">
              @for (p of room.players; track p.id) {
                <li>
                  <button
                    type="button" class="locker" [class.wrong]="room.wrong.has(p.id)"
                    [disabled]="room.wrong.has(p.id) || busy()"
                    (click)="tap(p.id)"
                  >
                    <span class="vents" aria-hidden="true"></span>
                    <app-avatar [src]="p.headshotUrl" [name]="p.name" />
                    <!-- The button is named by its plate, as it reads on screen. -->
                    <span class="plate">{{ p.name }}</span>
                    @if (room.wrong.has(p.id)) {
                      <span class="visually-hidden">, not him</span>
                    }
                    @if (room.wrong.has(p.id)) {
                      <span class="stamp" aria-hidden="true">Belongs</span>
                    }
                  </button>
                </li>
              }
            </ul>
            @if (room.hint) {
              <p class="note" role="status"><b>Not him.</b> {{ room.hint }}</p>
            }
          </section>
        }

        @if (done().length) {
          <ol class="cleared" [attr.aria-label]="s.answer ? 'Every room' : 'Rooms cleared'">
            @for (r of done(); track r.index) {
              <li [class.missed]="!r.found">
                <span class="num">{{ r.index + 1 }}</span>
                @if (r.odd; as odd) {
                  <app-avatar [src]="odd.headshotUrl" [name]="odd.name" />
                  <div class="why">
                    <b>{{ odd.name }}</b>
                    <small>{{ r.found ? "didn't belong." : 'was the odd one out.' }} {{ r.link }}</small>
                    <span class="three">
                      @for (p of belonged(r); track p.id) {
                        <app-avatar [src]="p.headshotUrl" [name]="p.name" [attr.title]="p.name" />
                      }
                      <small class="others">{{ others(r) }}</small>
                    </span>
                  </div>
                  @if (r.logo) {
                    <app-avatar class="logo" [src]="r.logo" [name]="teamOf(r.link)" />
                  }
                }
              </li>
            }
          </ol>
        }
      }
    </app-game-shell>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .room { display: grid; gap: var(--space-3); }
    .sign { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
    .pips { list-style: none; margin: 0; padding: 0; display: flex; gap: var(--space-1); }
    .pips li { width: var(--space-3); height: var(--space-3); border-radius: var(--radius-pill); border: 2px solid var(--navy); }
    .pips li.done { background: var(--mustard); }
    .pips li.here { outline: 2px solid var(--teal); outline-offset: 2px; }
    .ask { margin: 0; text-align: center; font: 400 var(--fs-lg)/1.2 var(--display); }

    /* A row of steel lockers: vents at the top, the player's face, and a name plate. */
    .lockers { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-2); }
    .locker {
      position: relative; width: 100%; height: 100%; min-height: 168px; display: grid; justify-items: center; align-content: start; gap: var(--space-2);
      padding: var(--space-3) var(--space-1) var(--space-2); border-radius: var(--radius-md); cursor: pointer;
      border: 3px solid var(--navy); color: var(--print-cream); font: inherit;
      background:
        linear-gradient(90deg, color-mix(in srgb, var(--print-navy) 18%, transparent) 0 var(--space-1), transparent var(--space-1)),
        linear-gradient(180deg, var(--teal), color-mix(in srgb, var(--teal) 70%, var(--print-navy)));
      box-shadow: var(--card-lift); transition: transform var(--dur-fast) ease;
    }
    .locker:hover:not(:disabled) { transform: translateY(-3px); }
    .locker:focus-visible { outline: 3px solid var(--mustard); outline-offset: 3px; }
    .locker:disabled { cursor: default; }
    .vents {
      width: 60%; height: var(--space-3); border-radius: var(--radius-sm);
      background: repeating-linear-gradient(180deg, color-mix(in srgb, var(--print-navy) 40%, transparent) 0 2px, transparent 2px 5px);
    }
    .locker app-avatar { --size: 72px; border-color: var(--print-cream); }
    .plate {
      max-width: 100%; padding: var(--space-1) var(--space-2); border-radius: var(--radius-sm); background: var(--print-cream); color: var(--print-navy);
      font-weight: 700; font-size: var(--fs-xs); line-height: 1.15; text-align: center; overflow-wrap: anywhere;
    }
    .locker.wrong { filter: grayscale(.9); opacity: .7; }
    .stamp {
      position: absolute; top: 40%; left: 50%; transform: translate(-50%, -50%) rotate(-12deg); padding: 0 var(--space-2);
      border: 3px solid var(--red); border-radius: var(--radius-sm); color: var(--red); background: color-mix(in srgb, var(--print-cream) 90%, transparent);
      font: 400 var(--fs-sm)/1.3 var(--display); letter-spacing: .03em; text-transform: uppercase;
    }
    @media (prefers-reduced-motion: reduce) { .locker { transition: none; } .locker:hover:not(:disabled) { transform: none; } }

    .note { margin: 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--surface); border-left: 4px solid var(--red); }

    .cleared { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-2); }
    .cleared li {
      display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2); border-radius: var(--radius-md);
      background: var(--surface); border-left: 4px solid var(--teal);
    }
    .cleared li.missed { border-left-color: var(--red); }
    .cleared li.missed app-avatar { filter: grayscale(1); }
    .cleared app-avatar { --size: 40px; }
    .cleared .why { flex: 1; display: grid; min-width: 0; line-height: 1.25; }
    .three { display: flex; align-items: center; gap: var(--space-1); flex-wrap: wrap; margin-top: var(--space-1); }
    .three app-avatar { --size: 26px; border-width: 1px; }
    .cleared .logo { --size: 44px; border-color: var(--gold); }
    .cleared small { font-size: var(--fs-sm); }
    .cleared .others { color: var(--muted); font-size: var(--fs-xs); }
    .num { font: 400 var(--fs-md)/1 var(--display); color: var(--muted); width: 1.2em; text-align: center; }

    /* Four across is too tight on a phone: two by two. */
    @media (max-width: 520px) {
      .lockers { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .locker { min-height: 150px; }
    }
  `,
})
export class WrongLocker {
  /** From the address: a past or practice puzzle's id; absent for today's. */
  readonly puzzleId = input<string>();
  /** From the route's data: "nfl", "mlb" or "nhl" on that edition's address. */
  readonly league = input<League>();

  private readonly store = inject(GameStore);

  protected readonly leagueName = computed(() => LEAGUE_NAMES[this.store.league()]);
  protected readonly busy = this.store.busy;
  protected readonly state = computed(
    () => this.store.state() as GameState<LockerPayload, null, LockerFeedback, LockerAnswer> | null,
  );
  protected readonly rooms = computed(() => {
    const s = this.state();
    return s ? lockerRooms(s.payload, s.guesses, s.answer) : [];
  });
  /** The first room still to clear, while the game is on. */
  protected readonly current = computed(() => (this.state()?.answer ? null : this.rooms().find((r) => !r.found) ?? null));
  /** Rooms cleared so far, or every room once the game is over. */
  protected readonly done = computed(() => (this.state()?.answer ? this.rooms() : this.rooms().filter((r) => r.found)));
  protected readonly cleared = computed(() => this.rooms().filter((r) => r.found).length);
  /** The shell counts names; this game clears rooms. */
  protected readonly verdict = computed(() => {
    const s = this.state();
    if (s?.status !== 'won') return '';
    const misses = s.guesses.filter(isMiss).length;
    return misses === 0 ? 'Every room, no misses' : `Every room, ${misses} ${misses === 1 ? 'miss' : 'misses'}`;
  });
  protected readonly share = computed(() => [shareMarks(this.rooms())]);

  constructor() {
    loadFromRoute(this.store, 'wrong-locker', this.puzzleId, this.league);
    // On a small phone the note under the lockers is below the fold, so the hint is also said at the top.
    noticeOnMiss(this.store, this.state, (now) => (now.guesses.at(-1)?.feedback as { hint?: string } | null)?.hint ?? null);
  }

  protected readonly teamOf = teamOf;

  protected tap(playerId: number): void {
    if (!this.store.busy()) this.store.guess(playerId);
  }

  /** The three who did belong. */
  protected belonged(room: LockerRoom): LockerPlayer[] {
    return room.players.filter((p) => p.id !== room.odd?.id);
  }

  /** "With Smith, Jones and Brown": the three who did belong. */
  protected others(room: LockerRoom): string {
    const names = this.belonged(room).map((p) => p.name);
    return names.length ? `With ${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : '';
  }
}

