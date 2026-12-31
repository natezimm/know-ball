import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { GameState, LEAGUE_NAMES, League } from '../../core/game-api';
import { GameStore } from '../../core/game-store';
import { loadFromRoute } from '../../core/puzzle-route';
import { Avatar } from '../../shared/avatar/avatar';
import { GameShell } from '../../shared/game-shell/game-shell';

export interface DraftProspect {
  playerId: number;
  name: string;
  headshotUrl: string | null;
  position: string | null;
  college: string | null;
  /** His first team, nearly always the one that drafted him; missing on older puzzles. */
  team?: DraftTeam | null;
}

export interface DraftTeam {
  name: string;
  abbreviation: string;
  logoUrl: string | null;
}

export interface DraftPayload {
  /** The draft: 2003 is the 2003 draft. */
  year: number;
  /** The five, shuffled. */
  players: DraftProspect[];
}

/** In his real place, one place off, or further. */
export type DraftMark = 'exact' | 'near' | 'far';

/** One try: the order sent, first pick first, and a mark for each place. */
export interface DraftFeedback {
  order: number[];
  marks: DraftMark[];
}

export interface DraftPick {
  playerId: number;
  name: string;
  headshotUrl: string | null;
  pick: number;
  career: string;
  team?: DraftTeam | null;
}

/** Sent once the game is over: the five in the order they were picked. */
export interface DraftAnswer {
  picks: DraftPick[];
}

/** Know Ball's own marks, shared with Letter Jacket: filled in place, half one off, empty further. */
export const MARK_DOTS: Record<DraftMark, string> = { exact: '●', near: '◐', far: '○' };
const MARK_WORDS: Record<DraftMark, string> = { exact: 'in place', near: 'one off', far: 'further off' };
const ORDINALS = ['1st', '2nd', '3rd', '4th', '5th'];

/** The board's order after the latest try: that try's order, or the order the puzzle came in. */
export function startingOrder(payload: DraftPayload, tries: DraftFeedback[]): number[] {
  return tries.at(-1)?.order ?? payload.players.map((p) => p.playerId);
}

/** The players the latest try put in their real place: they stay there. */
export function lockedIds(tries: DraftFeedback[]): Set<number> {
  const last = tries.at(-1);
  return new Set(last ? last.order.filter((_, i) => last.marks[i] === 'exact') : []);
}

/**
 * Moves the player at <code>from</code> one place earlier (-1) or later (1), swapping with the nearest place in
 * that direction that is not locked. Returns the order unchanged when there is nowhere to go.
 */
export function step(order: number[], from: number, direction: -1 | 1, locked: Set<number>): number[] {
  for (let i = from + direction; i >= 0 && i < order.length; i += direction) {
    if (locked.has(order[i])) continue;
    return swap(order, from, i);
  }
  return order;
}

/**
 * Takes the player at <code>from</code> out and puts him in at <code>to</code>, the unlocked players between shifting
 * up or down a place and the locked ones staying put. Returns the order unchanged when either place is locked.
 */
export function moveTo(order: number[], from: number, to: number, locked: Set<number>): number[] {
  if (from === to || locked.has(order[from]) || locked.has(order[to])) return order;
  const open = order.map((_, i) => i).filter((i) => !locked.has(order[i]));
  const ids = open.map((i) => order[i]);
  const [id] = ids.splice(open.indexOf(from), 1);
  ids.splice(open.indexOf(to), 0, id);
  const next = [...order];
  open.forEach((place, k) => (next[place] = ids[k]));
  return next;
}

export function swap(order: number[], a: number, b: number): number[] {
  const next = [...order];
  [next[a], next[b]] = [next[b], next[a]];
  return next;
}

/** "●◐○○◐": one try's marks as a share line. */
export function markLine(feedback: DraftFeedback): string {
  return feedback.marks.map((m) => MARK_DOTS[m]).join('');
}

/**
 * Draft Class: five players from one draft class, shuffled. Put them back in the order they were picked, in three
 * tries. Drag a player to his place, tap one player and then another to swap them, or use the arrows. After a try each player shows a mark, and the
 * ones in their real place lock.
 */
/** The first draft class each edition draws from, as the server has it. */
const FIRST_CLASS: Record<League, number> = { nba: 1980, nfl: 1999, mlb: 1965, nhl: 1979 };

@Component({
  selector: 'app-draft-class',
  host: {
    '(document:pointermove)': 'dragMove($event)',
    '(document:pointerup)': 'dragEnd(true)',
    '(document:pointercancel)': 'dragEnd(false)',
    '(touchmove)': 'holdPage($event)',
  },
  imports: [Avatar, GameShell, NgTemplateOutlet],
  providers: [GameStore],
  template: `
    <app-game-shell
      name="Draft Class" trim="var(--teal)" ordering practice [leagues]="['nba', 'nfl', 'mlb', 'nhl']"
      [shareRows]="rows()" [resultName]="className()" [resultImage]="state()?.answer?.picks?.[0]?.headshotUrl ?? null" [resultImageName]="state()?.answer?.picks?.[0]?.name ?? ''"
    >
      <ng-template #help><div>
        <p>
          Here are five players from one {{ leagueName() }} draft class, in no particular order. Put them
          back in the order they were picked: the earliest pick on top.
        </p>
        <p>Drag a player to a new place, tap one player and then another to swap them, or move a player with his arrows. Then lock in your order.</p>
        <p>
          You get three tries. After each, every player gets a mark: <b>●</b> he is in his real place and locks there,
          <b>◐</b> he is one place off, <b>○</b> he is further away.
        </p>
        <p>
          The five were picked at least three places apart, so knowing the class beats guessing. The answer shows each
          pick number and how the career went.
        </p>
        <p>Classes come from {{ firstClass() }} to last year.</p>
      </div></ng-template>

      @if (state()?.answer) {
        <span answer class="kb-result-detail">{{ leagueName() }} · picks {{ pickRange() }}</span>
      }

      @if (state(); as s) {
        @if (!s.answer) {
          <article class="board" [attr.aria-label]="className() + ', ' + leagueName() + ' draft board'">
            <header class="plaque">
              <b>{{ className() }}</b>
              <small>Earliest pick on top</small>
            </header>
            <ol class="slots">
              @for (id of order(); track id; let i = $index) {
                @let p = prospect(id);
                <li class="slot" [class.locked]="locked().has(id)" [class.selected]="selected() === i"
                  [class.dragging]="dragFrom() === i" [class.drop]="dragOver() === i && dragFrom() !== i"
                  [style.transform]="dragFrom() === i ? 'translateY(' + dragDy() + 'px)' : null" [attr.data-mark]="markAt(i)">
                  <span class="rank" aria-hidden="true">{{ ordinal(i) }}</span>
                  <!-- Named by what it shows, with the slot, team and state read out around it, so the name a voice
                       control user sees is the name the button answers to. -->
                  <button type="button" class="who" [disabled]="locked().has(id) || store.busy()" [attr.aria-pressed]="selected() === i"
                    (pointerdown)="dragStart($event, i)" (click)="tap(i)">
                    <span class="visually-hidden">{{ ordinal(i) }}: </span>
                    <ng-container *ngTemplateOutlet="face; context: { $implicit: p }" />
                    <span class="name">
                      <b>{{ p.name }}</b>
                      <small>{{ details(p) }}</small>
                    </span>
                    <span class="visually-hidden">{{ (p.team ? ', ' + p.team.name : '') + (locked().has(id) ? ', locked in place' : selected() === i ? ', selected' : '') }}</span>
                    @if (markAt(i); as m) {
                      <i class="mark" [class]="'mark ' + m" [attr.title]="markWord(m)"></i>
                    }
                  </button>
                  @if (!locked().has(id)) {
                    <span class="moves">
                      <button type="button" class="kb-icon move" [disabled]="!canMove(i, -1) || store.busy()" [attr.aria-label]="'Move ' + p.name + ' earlier'" (click)="move(i, -1)">
                        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3l6 7H2z" /></svg>
                      </button>
                      <button type="button" class="kb-icon move" [disabled]="!canMove(i, 1) || store.busy()" [attr.aria-label]="'Move ' + p.name + ' later'" (click)="move(i, 1)">
                        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13l6-7H2z" /></svg>
                      </button>
                    </span>
                  } @else {
                    <span class="lock" aria-hidden="true">Locked</span>
                  }
                </li>
              }
            </ol>
          </article>

          <p class="visually-hidden" role="status">{{ moved() }}</p>
          <button type="button" class="kb-btn primary submit" [disabled]="store.busy() || tried()" (click)="submit()">
            {{ tried() ? 'You tried this order' : 'Lock in order · try ' + (s.guesses.length + 1) + ' of ' + s.maxGuesses }}
          </button>
        } @else {
          <ol class="reveal" aria-label="The real order">
            @for (p of s.answer.picks; track p.playerId; let i = $index) {
              <li [class.right]="finalMarks()[i] === 'exact'">
                <span class="pick"><small>Pick</small><b>{{ p.pick }}</b></span>
                <ng-container *ngTemplateOutlet="face; context: { $implicit: p }" />
                <span class="name"><b>{{ p.name }}</b><small>{{ p.career }}</small>@if (p.team) {<small class="team-name">{{ p.team.name }}</small>}</span>
              </li>
            }
          </ol>
        }

        @if (tries().length) {
          <ol class="tries" aria-label="Your tries">
            @for (t of tries(); track $index) {
              <li>
                <span class="kb-label">Try {{ $index + 1 }}</span>
                <span class="dots" role="img" [attr.aria-label]="triesLabel(t)">
                  @for (m of t.marks; track $index) {
                    <i class="mark" [class]="'mark ' + m"></i>
                  }
                </span>
              </li>
            }
          </ol>
        }
      }
    </app-game-shell>

    <!-- A headshot with his first team's logo pinned to its corner, or the team's letters if the logo will not load. -->
    <ng-template #face let-p>
      <span class="face">
        <app-avatar [src]="p.headshotUrl" [name]="p.name" />
        @if (p.team; as team) {
          <!-- Hidden from screen readers: the team is named in words beside it. -->
          <span class="team" [class.badge]="!showLogo(team)" [attr.title]="team.name" aria-hidden="true">
            @if (showLogo(team)) {
              <img [src]="team.logoUrl" alt="" (error)="logoFailed(team)" />
            } @else {
              {{ team.abbreviation }}
            }
          </span>
        }
      </span>
    </ng-template>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    /* A draft board: navy card, a cream plaque on top, five ruled slots. */
    .board {
      display: grid; gap: var(--space-2); padding: 12px 10px 10px; border-radius: var(--radius-md);
      background: var(--print-navy); border: 3px solid var(--teal); box-shadow: var(--card-lift);
    }
    .plaque {
      display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 8px; padding: 4px 12px;
      border-radius: var(--radius-sm); background: var(--stock); color: var(--navy); border: 2px solid var(--gold);
    }
    .plaque b { font: 400 var(--fs-md)/1.2 var(--display); }
    .plaque small { font-size: var(--fs-xs); font-weight: 700; color: var(--muted); }

    .slots { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .slot {
      display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; align-items: center; gap: 6px;
      padding: 4px 6px 4px 4px; border-radius: var(--radius-sm); background: rgb(246 236 210 / .08);
      border: 2px solid transparent; transition: border-color var(--dur-fast) var(--ease-out), background-color var(--dur-fast) var(--ease-out);
    }
    .rank { font: 400 var(--fs-sm)/1 var(--display); color: var(--print-cream); text-align: center; opacity: .8; }
    .who {
      display: flex; align-items: center; gap: 8px; min-width: 0; min-height: 48px; padding: 2px 4px; border: 0; border-radius: var(--radius-sm);
      background: none; color: var(--print-cream); font: inherit; text-align: left; cursor: pointer;
    }
    .who:disabled { cursor: default; }
    .who:not(:disabled) { cursor: grab; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    .slot.dragging { position: relative; z-index: 2; transition: none; background: var(--print-navy); border-color: var(--mustard); box-shadow: var(--card-lift); }
    .slot.dragging .who { cursor: grabbing; }
    .slot.drop { border-style: dashed; border-color: var(--mustard); }
    .who:focus-visible { outline: 3px solid var(--mustard); outline-offset: 1px; }
    .face { position: relative; flex: none; display: grid; }
    .team {
      position: absolute; right: -6px; bottom: -4px; display: grid; place-items: center; width: 28px; height: 28px;
      border-radius: 50%; background: #fff; border: 2px solid var(--navy); overflow: hidden;
    }
    .team img { width: 22px; height: 22px; object-fit: contain; }
    /* The plate stays white in both themes, so its letters keep the printed navy rather than the theme's ink. */
    .team.badge { width: auto; min-width: 28px; padding: 0 3px; border-radius: var(--radius-pill); color: var(--print-navy); font: 400 var(--fs-2xs)/1 var(--display); }
    .who app-avatar { --size: 48px; border-color: var(--print-cream); }
    .who .face { margin-right: 4px; }
    .name { display: grid; min-width: 0; line-height: 1.15; }
    /* A name breaks between words; only a word too long for the line on its own is split. */
    .name b { font-weight: 700; overflow-wrap: break-word; }
    .name small { font-size: var(--fs-xs); opacity: .85; }
    /* Know Ball's marks, drawn rather than typed so every font shows them alike: filled, half, empty. */
    .mark { flex: none; width: 16px; height: 16px; border: 2px solid currentColor; border-radius: 50%; box-sizing: border-box; }
    .mark.exact { background: currentColor; }
    .mark.near { background: linear-gradient(90deg, currentColor 50%, transparent 50%); }
    .who .mark { margin-left: auto; color: var(--print-cream); }
    .slot.locked .who .mark { color: var(--mustard-ink); }
    .moves { display: flex; gap: 4px; }
    .move { width: 36px; height: 36px; background: var(--stock); color: var(--navy); }
    .move svg { width: 14px; height: 14px; }
    .lock {
      padding: 2px 8px; border-radius: var(--radius-pill); background: var(--mustard); color: var(--mustard-ink);
      font-size: var(--fs-xs); font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
    }
    .slot.selected { border-color: var(--mustard); background: rgb(224 165 38 / .2); }
    .slot.locked { background: var(--mustard); }
    .slot.locked .rank, .slot.locked .who { color: var(--mustard-ink); }
    .slot.locked .rank { opacity: 1; }
    .slot.locked .who app-avatar { border-color: var(--mustard-ink); }
    .slot.locked .lock { background: var(--print-navy); color: var(--print-cream); }
    .slot[data-mark="near"] { border-left-color: var(--teal); }
    @media (prefers-reduced-motion: reduce) { .slot { transition: none; } }

    .submit { justify-self: stretch; }

    .reveal { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .reveal li {
      display: grid; grid-template-columns: 52px auto minmax(0, 1fr); align-items: center; gap: 10px; padding: 6px 8px;
      border-radius: var(--radius-md); background: var(--surface); border: 2px solid var(--navy);
    }
    .reveal li.right { border-color: var(--teal); box-shadow: inset 4px 0 0 var(--teal); }
    .reveal app-avatar { --size: 48px; }
    .reveal .face { margin-right: 4px; }
    .reveal .team-name { font-weight: 700; color: var(--navy); }
    .pick { display: grid; justify-items: center; line-height: 1; color: var(--navy); }
    .pick small { font-size: var(--fs-xs); font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
    .pick b { font: 400 var(--fs-xl)/1.1 var(--display); }
    .reveal .name small { color: var(--muted); opacity: 1; }

    .tries { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
    .tries li { display: flex; align-items: center; gap: 12px; padding: 4px 2px; border-bottom: 1px dashed var(--miss-line); }
    .tries .dots { display: flex; gap: 6px; color: var(--navy); }
    .tries .mark { width: 18px; height: 18px; }

    /* Phones: the arrows stack, so the name keeps the width it needs. */
    @media (max-width: 420px) {
      .slot { grid-template-columns: 28px minmax(0, 1fr) auto; gap: 4px; }
      .moves { flex-direction: column; }
      .who { gap: 6px; }
      .who app-avatar { --size: 44px; }
    }
    @media (max-width: 360px) {
      .slot { grid-template-columns: 30px minmax(0, 1fr) auto; gap: 4px; }
      .rank { font-size: var(--fs-xs); }
      .who { padding-inline: 2px; }
      .who app-avatar { --size: 36px; }
      .move { width: 32px; height: 32px; }
    }
  `,
})
export class DraftClass {
  /** From the address: a past or practice puzzle's id; absent for today's. */
  readonly puzzleId = input<string>();
  /** From the route's data: "nfl", "mlb" or "nhl" on that edition's addresses. */
  readonly league = input<League>();

  protected readonly store = inject(GameStore);

  protected readonly leagueName = computed(() => LEAGUE_NAMES[this.store.league()]);
  /** The first class each edition draws from, as the server has it: MLB's first draft, the NHL's first Entry Draft. */
  protected readonly firstClass = computed(() => FIRST_CLASS[this.store.league()]);
  protected readonly state = computed(() => this.store.state() as GameState<DraftPayload, null, DraftFeedback, DraftAnswer> | null);
  protected readonly tries = computed(() => (this.state()?.guesses ?? []).map((g) => g.feedback).filter((f): f is DraftFeedback => !!f));
  protected readonly locked = computed(() => lockedIds(this.tries()));
  /** "Class of 2003". */
  protected readonly className = computed(() => (this.state() ? `Class of ${this.state()!.payload.year}` : ''));
  protected readonly line = markLine;

  /** The board as the player has arranged it, reset to the latest try's order whenever a try comes back. */
  protected readonly order = linkedSignal<number[]>(() => {
    const s = this.state();
    return s ? startingOrder(s.payload, this.tries()) : [];
  });
  /** The place tapped first, waiting for a second tap to swap with. */
  protected readonly selected = linkedSignal<number[], number | null>({ source: this.order, computation: () => null });
  /** Read out after each move. */
  protected readonly moved = signal('');

  /** Whether the board as it stands is an order already tried. */
  protected readonly tried = computed(() => {
    const key = this.order().join(',');
    return this.tries().some((t) => t.order.join(',') === key);
  });

  /** The marks of the last try, by place, for the reveal. */
  protected readonly finalMarks = computed<(DraftMark | null)[]>(() => {
    const s = this.state();
    const last = this.tries().at(-1);
    if (!s?.answer || !last) return [];
    return s.answer.picks.map((p, i) => (last.order[i] === p.playerId ? 'exact' : null));
  });

  protected readonly pickRange = computed(() => {
    const picks = this.state()?.answer?.picks ?? [];
    return picks.length ? `${picks[0].pick} to ${picks[picks.length - 1].pick}` : '';
  });

  /** One line of dots per try. */
  protected readonly rows = computed(() => this.tries().map(markLine));

  constructor() {
    loadFromRoute(this.store, 'draft-class', this.puzzleId, this.league);
  }

  protected prospect(id: number): DraftProspect {
    return this.state()!.payload.players.find((p) => p.playerId === id)!;
  }

  /** Logos that failed to load: their team shows its letters instead. */
  private readonly brokenLogos = signal(new Set<string>());

  protected showLogo(team: DraftTeam): boolean {
    return !!team.logoUrl && !this.brokenLogos().has(team.logoUrl);
  }

  protected logoFailed(team: DraftTeam): void {
    if (team.logoUrl) this.brokenLogos.update((set) => new Set(set).add(team.logoUrl!));
  }

  protected details(p: DraftProspect): string {
    return [p.position, p.college].filter(Boolean).join(' · ');
  }

  protected ordinal(i: number): string {
    return ORDINALS[i] ?? `${i + 1}th`;
  }

  /** The mark the latest try gave this place, while the board still holds that try's order. */
  protected markAt(i: number): DraftMark | null {
    const last = this.tries().at(-1);
    return last && last.order[i] === this.order()[i] ? last.marks[i] : null;
  }

  protected markWord(mark: DraftMark): string {
    return MARK_WORDS[mark];
  }

  protected triesLabel(t: DraftFeedback): string {
    const count = (m: DraftMark) => t.marks.filter((x) => x === m).length;
    return `${count('exact')} in place, ${count('near')} one off, ${count('far')} further off`;
  }

  /** The place being dragged, how far it has moved, and the place it would land in. */
  protected readonly dragFrom = signal<number | null>(null);
  protected readonly dragDy = signal(0);
  protected readonly dragOver = signal<number | null>(null);
  private drag: { pointerId: number; touch: boolean; from: number; x: number; y: number; rects: DOMRect[]; timer?: ReturnType<typeof setTimeout> } | null = null;
  /** Set as a drag ends, so the click that follows the release does not count as a tap. */
  private dropped = false;

  /**
   * A mouse drag starts once the pointer moves; a touch drag once the finger rests a moment, so a swipe still
   * scrolls the page.
   */
  protected dragStart(event: PointerEvent, i: number): void {
    if (event.button !== 0 || this.store.busy() || this.locked().has(this.order()[i])) return;
    const slots = (event.currentTarget as HTMLElement).closest('.slots')?.querySelectorAll('.slot') ?? [];
    this.drag = { pointerId: event.pointerId, touch: event.pointerType === 'touch', from: i, x: event.clientX, y: event.clientY, rects: [...slots].map((s) => s.getBoundingClientRect()) };
    if (this.drag.touch) this.drag.timer = setTimeout(() => this.lift(), 180);
  }

  protected dragMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (this.dragFrom() === null) {
      if (drag.touch) {
        if (Math.hypot(dx, dy) > 8) this.dragEnd(false);
        return;
      }
      if (Math.abs(dy) < 6) return;
      this.lift();
    }
    this.dragDy.set(dy);
    const over = drag.rects.findIndex((r, k) => event.clientY < r.bottom || k === drag.rects.length - 1);
    this.dragOver.set(over >= 0 && !this.locked().has(this.order()[over]) ? over : null);
  }

  protected dragEnd(drop: boolean): void {
    const drag = this.drag;
    if (!drag) return;
    clearTimeout(drag.timer);
    const over = this.dragOver();
    if (this.dragFrom() !== null) {
      this.dropped = true;
      setTimeout(() => (this.dropped = false));
      if (drop && over !== null && over !== drag.from) {
        const id = this.order()[drag.from];
        this.place(moveTo(this.order(), drag.from, over, this.locked()), id, over);
      }
    }
    this.drag = null;
    this.dragFrom.set(null);
    this.dragOver.set(null);
    this.dragDy.set(0);
  }

  /** Once a touch drag has started, the finger moves the player rather than the page. */
  protected holdPage(event: TouchEvent): void {
    if (this.dragFrom() !== null && event.cancelable) event.preventDefault();
  }

  private lift(): void {
    if (!this.drag) return;
    this.selected.set(null);
    this.dragFrom.set(this.drag.from);
  }

  protected canMove(i: number, direction: -1 | 1): boolean {
    return step(this.order(), i, direction, this.locked()) !== this.order();
  }

  /** First tap picks a player; a second on another swaps them; a second on the same one lets go. */
  protected tap(i: number): void {
    if (this.dropped) return;
    const first = this.selected();
    if (first === null) {
      this.selected.set(i);
      return;
    }
    if (first !== i) this.place(swap(this.order(), first, i), this.order()[first], i);
    else this.selected.set(null);
  }

  protected move(i: number, direction: -1 | 1): void {
    const next = step(this.order(), i, direction, this.locked());
    if (next === this.order()) return;
    const id = this.order()[i];
    this.place(next, id, next.indexOf(id));
  }

  protected submit(): void {
    if (this.tried()) return;
    this.store.order(this.order());
  }

  private place(next: number[], id: number, at: number): void {
    this.order.set(next);
    this.moved.set(`${this.prospect(id).name} moved to ${this.ordinal(at)}`);
  }
}
