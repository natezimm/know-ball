import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GameApi, LEAGUE_NAMES, TodayEntry } from '../../core/game-api';
import { GAMES, easternDate, nextEasternMidnight } from '../../core/games';
import { numbersToday } from '../../core/numbers-today';
import { TodayItem, todayPlan } from '../../core/today-plan';
import { Countdown } from '../countdown/countdown';

/** Wide enough for a game and the rail side by side; below this the rail is not drawn or fetched. */
export const RAIL_QUERY = '(min-width: 1100px)';

/**
 * The column beside a game on a wide screen: today's puzzles across every game, the one on screen marked,
 * the next one to play and the time to the next set. On a phone or tablet the home page's Today strip does this job.
 */
@Component({
  selector: 'app-today-rail',
  imports: [RouterLink, Countdown],
  template: `
    @if (wide()) {
      <aside class="rail" aria-labelledby="rail-title">
        <h2 id="rail-title" class="kb-label">Today · {{ dateLabel() }}</h2>
        @if (plan(); as plan) {
          <p class="count"><strong>{{ plan.played }}</strong> of {{ plan.total }} played</p>
          <span class="meter" aria-hidden="true"><i [style.width.%]="plan.total ? plan.played / plan.total * 100 : 0"></i></span>
          <!-- Each chip's name starts from the word it shows (NBA, Play), so voice control finds it by what is on screen. -->
          <ul class="games">
            @for (row of rows(); track row.game) {
              <li>
                <span class="name">{{ row.name }}</span>
                <span class="chips">
                  @for (item of row.items; track item.key) {
                    <a class="chip" [routerLink]="item.link" [class.here]="item.key === current()" [class.done]="item.status.done && !item.status.missed"
                      [class.missed]="item.status.missed" [class.playing]="item.status.playing"
                      [attr.aria-current]="item.key === current() ? 'page' : null" [attr.aria-label]="(item.league ? row.name + ' ' + leagueNames[item.league] : 'Play ' + item.title) + ': ' + item.status.label">
                      {{ item.league ? leagueNames[item.league] : 'Play' }}
                    </a>
                  }
                </span>
              </li>
            }
          </ul>
          @if (upNext(); as next) {
            <a class="kb-btn primary go" [routerLink]="next.link">{{ next.status.playing ? 'Carry on' : 'Up next' }}: {{ next.title }}<span aria-hidden="true">&nbsp;→</span></a>
          } @else {
            <p class="done">That's every puzzle for today.</p>
          }
          <p class="reset">New puzzles in <app-countdown [until]="midnight()" (done)="midnight.set(nextMidnight()); load()" /></p>
        } @else if (failed()) {
          <p class="note">Today's progress could not be loaded.</p>
        } @else {
          <span class="kb-skeleton" aria-hidden="true"></span>
        }
      </aside>
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    .rail {
      position: sticky; top: 96px; display: grid; gap: var(--space-3); padding: var(--space-5);
      background: var(--surface); border: 2px solid var(--navy); border-radius: var(--radius-lg); box-shadow: var(--card-lift);
    }
    h2 { margin: 0; color: var(--accent); }
    .count { margin: 0; font-size: var(--fs-md); }
    .count strong { font: 400 var(--fs-xl)/1 var(--display); }
    .meter { display: block; height: 6px; border-radius: var(--radius-pill); background: var(--surface-2); overflow: hidden; }
    .meter i { display: block; height: 100%; background: var(--ok); border-radius: inherit; transition: width var(--dur-slow) var(--ease-out); }
    .games { list-style: none; margin: var(--space-1) 0 0; padding: 0; display: grid; gap: var(--space-3); }
    .games li { display: grid; gap: var(--space-1); }
    .name { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--muted); }
    .chips { display: flex; flex-wrap: wrap; gap: var(--space-1); }
    .chip {
      min-width: 46px; padding: 3px 8px; text-align: center; border: 2px solid var(--navy); border-radius: var(--radius-pill);
      color: var(--navy); text-decoration: none; font-size: var(--fs-2xs); font-weight: 700; letter-spacing: .06em;
      transition: background-color var(--dur-fast) var(--ease-out);
    }
    .chip:hover { background: var(--surface-2); }
    .chip.playing { background: var(--close); color: var(--close-ink); }
    .chip.done { background: var(--ok); border-color: var(--ok); color: var(--ok-ink); }
    .chip.missed { background: var(--miss); border-color: var(--miss-line); color: var(--miss-ink); }
    .chip.here { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--accent); }
    .go { margin-top: var(--space-2); padding: 10px 14px; text-align: center; white-space: normal; line-height: 1.3; }
    .done, .note { margin: 0; font-size: var(--fs-sm); color: var(--muted); }
    .reset { margin: 0; font-size: var(--fs-xs); color: var(--muted); }
    .kb-skeleton { height: 240px; }
  `,
})
export class TodayRail {
  /** The puzzle on screen, as a TodayItem key: "career-path" or "career-path/nfl". */
  readonly current = input.required<string>();
  /** Changes when the game on screen finishes, so the rail counts it. */
  readonly refresh = input<unknown>(null);

  private readonly api = inject(GameApi);
  protected readonly leagueNames = LEAGUE_NAMES;
  protected readonly wide = signal(false);
  private readonly entries = signal<TodayEntry[] | null>(null);
  /** Games paused by their feature flag, left out of the count and never suggested next. */
  private readonly paused = signal<string[]>([]);
  private pausedAsked = false;
  protected readonly failed = signal(false);
  protected readonly midnight = signal(nextEasternMidnight());
  protected readonly nextMidnight = nextEasternMidnight;
  /** Today's Eastern date, read again on every load so a game left open overnight shows the new day. */
  private readonly day = signal(easternDate());
  protected readonly dateLabel = computed(() => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' })
    .format(new Date(`${this.day()}T12:00:00-05:00`)));

  protected readonly plan = computed(() => {
    const entries = this.entries();
    return entries ? todayPlan(entries, numbersToday(this.day()), this.paused()) : null;
  });
  /** Today's puzzles grouped under their game, in the site's order. */
  protected readonly rows = computed(() => {
    const items = this.plan()?.items ?? [];
    return GAMES.map((g) => ({ game: g.slug, name: g.name, items: items.filter((i) => i.game === g.slug) })).filter((r) => r.items.length);
  });
  /** The next puzzle to play that is not the one on screen. */
  protected readonly upNext = computed<TodayItem | null>(() => {
    const items = (this.plan()?.items ?? []).filter((i) => i.key !== this.current());
    return items.find((i) => i.status.playing) ?? items.find((i) => i.status.open && !i.status.done) ?? null;
  });

  constructor() {
    const query = typeof matchMedia === 'function' ? matchMedia(RAIL_QUERY) : null;
    const update = () => this.wide.set(query?.matches ?? false);
    update();
    query?.addEventListener('change', update);
    inject(DestroyRef).onDestroy(() => query?.removeEventListener('change', update));
    // Fetch only on a wide screen, and again whenever the game on screen moves on.
    effect(() => {
      this.refresh();
      this.current();
      if (this.wide()) this.load();
    });
  }

  protected load(): void {
    if (!this.pausedAsked) {
      this.pausedAsked = true;
      // Without this list every game counts; the rail still works.
      this.api.paused().subscribe({ next: (paused) => this.paused.set(paused), error: () => {} });
    }
    this.api.today().subscribe({
      next: (entries) => { this.day.set(easternDate()); this.entries.set(entries); this.failed.set(false); },
      error: () => this.failed.set(this.entries() === null),
    });
  }
}
