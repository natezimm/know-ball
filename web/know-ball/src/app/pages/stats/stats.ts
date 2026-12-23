import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { GameApi, GameStats, HistoryEntry, NumbersStats } from '../../core/game-api';
import { WORD_LENGTHS, WordLength, LengthStats, formatTime, getStats } from '../../games/letter-jacket/letter-jacket-stats';
import { GameSummary, letterJacket, overall, playerGames, recentResults, shortDate, winRate } from './stats-summary';

/** Each game's trim from the card set, as on the home page. */
const TRIM: Record<string, string> = {
  'letter-jacket': 'var(--red)',
  'scouting-report': 'var(--teal)',
  'career-path': 'var(--mustard)',
  'back-of-the-card': 'var(--gold)',
  'team-photo': 'var(--red)',
  'pass-it-on': 'var(--teal)',
  'trophy-room': 'var(--gold)',
  'wrong-locker': 'var(--teal)',
  'draft-class': 'var(--teal)',
  'born-and-raised': 'var(--teal)',
  'who-had-more': 'var(--red)',
  'home-field': 'var(--red)',
  'both-benches': 'var(--red)',
  'numbers-dont-lie': 'var(--navy)',
};

/**
 * The player's own record: an overall line across every game, their latest results, then a card per game with a
 * row for each league (or word length). There are no accounts, so this is the record of this browser: the daily
 * games and the quiz come from the server under the anonymous id, and Letter Jacket from this browser's storage.
 */
@Component({
  selector: 'app-stats',
  imports: [RouterLink, DecimalPipe],
  template: `
    <section class="hero">
      <p class="kicker">Your stats</p>
      <h1>The back of <span class="script">your card.</span></h1>
      <p class="lede">Every puzzle you finish in this browser, across every game and league.</p>
    </section>

    @if (loading()) {
      <div class="state loading" role="status">
        <span class="visually-hidden">Loading your stats…</span>
        <span class="kb-skeleton" aria-hidden="true"></span>
      </div>
    } @else {
      <section class="card overall" style="--trim: var(--navy)" aria-labelledby="overall-title">
        <div class="head">
          <h2 id="overall-title">Overall</h2>
          @if (whole().favorite; as fav) { <span class="kb-label fav">Most played: {{ fav }}</span> }
        </div>
        @if (failed()) {
          <p class="error" role="alert">Some of your stats could not be loaded, so these totals may be short.
            <button type="button" class="kb-link" (click)="load()">Try again</button></p>
        }
        @if (whole().played) {
          <dl class="line">
            <div><dd>{{ whole().played }}</dd><dt>Played</dt></div>
            <div><dd>{{ pct(whole().winRate) }}</dd><dt>Win %</dt></div>
            <div><dd>{{ whole().currentStreak }}</dd><dt>Streak</dt></div>
            <div><dd>{{ whole().bestStreak }}</dd><dt>Best</dt></div>
          </dl>
          <p class="gold"><span class="chip" aria-hidden="true">★</span>
            {{ whole().gold }} gold {{ whole().gold === 1 ? 'card' : 'cards' }}: first-guess solves, full team photos with no misses, perfect maps and perfect quizzes.</p>

          <h3 class="kb-label">Recent results</h3>
          @if (recent().length) {
            <ol class="recent">
              @for (r of recent(); track $index) {
                <li>
                  <span class="date">{{ date(r.date) }}</span>
                  <span class="what">
                    @if (r.link) { <a [routerLink]="r.link">{{ r.game }}</a> } @else { {{ r.game }} }
                    @if (r.league) { <span class="lg">{{ r.league }}</span> }
                  </span>
                  <em [class.won]="r.won === true" [class.lost]="r.won === false">{{ r.outcome }}</em>
                </li>
              }
            </ol>
          } @else {
            <p class="fine">Finished daily puzzles show up here.</p>
          }
        } @else {
          <p class="empty">No finished puzzles yet. Play today's games and your record starts here.</p>
          <a class="kb-btn primary" routerLink="/">Pick a game</a>
        }
      </section>

      @if (whole().played) {
        <h2 class="section">By game</h2>
        <ul class="games">
          @for (g of games(); track g.slug; let i = $index) {
            <li class="card game" [style.--trim]="trim(g.slug)" [attr.aria-labelledby]="'game-' + g.slug">
              <div class="head">
                <h3 id="game-{{ g.slug }}">{{ g.name }}</h3>
                <a class="kb-link" [routerLink]="'/' + g.slug" [attr.aria-label]="'Play ' + g.name">Play</a>
              </div>
              <dl class="line">
                <div><dd>{{ g.total.played }}</dd><dt>Played</dt></div>
                <div><dd>{{ pct(rate(g.total)) }}</dd><dt>Win %</dt></div>
                <div><dd>{{ g.total.currentStreak }}</dd><dt>Streak</dt></div>
                <div><dd>{{ g.total.bestStreak }}</dd><dt>Best</dt></div>
              </dl>
              <table class="split">
                <caption class="visually-hidden">{{ g.name }} by {{ g.slug === 'letter-jacket' ? 'daily and practice word length' : 'league' }}</caption>
                <thead><tr><th scope="col">{{ g.slug === 'letter-jacket' ? 'Round' : 'League' }}</th><th scope="col">Played</th><th scope="col">Win %</th><th scope="col">Streak</th><th scope="col">Avg</th></tr></thead>
                <tbody>
                  @for (l of g.lines; track l.label) {
                    <tr [class.none]="!l.played">
                      <th scope="row">{{ l.label }}</th>
                      <td>{{ l.played }}</td>
                      <td>{{ pct(rate(l)) }}</td>
                      <td>{{ l.currentStreak }}</td>
                      <td>{{ l.average === null ? '–' : (l.average | number: '1.1-1') }}</td>
                    </tr>
                  }
                </tbody>
              </table>
              <p class="fine">
                @if (g.averageOf === 'points') { Avg is points a day, wins and losses. } @else { Avg is {{ g.averageOf }} in a solve. }
                @if (g.slug === 'letter-jacket') {
                  Practice is kept in this browser.@if (fastest(); as f) { Fastest practice solve {{ f }}. }
                }
              </p>
              <span class="set-no" aria-hidden="true">No. {{ i + 1 }}</span>
            </li>
          }
          <li class="card game" [style.--trim]="trim('numbers-dont-lie')" aria-labelledby="game-numbers-dont-lie">
            <div class="head">
              <h3 id="game-numbers-dont-lie">Numbers Don't Lie</h3>
              <a class="kb-link" routerLink="/numbers-dont-lie" aria-label="Play Numbers Don't Lie">Play</a>
            </div>
            @if (numbers(); as n) {
              <dl class="line">
                <div><dd>{{ n.played }}</dd><dt>Played</dt></div>
                <div><dd>{{ n.played ? (n.correct / n.played | number: '1.1-1') : '–' }}</dd><dt>Avg</dt></div>
                <div><dd>{{ n.perfect }}</dd><dt>Perfect</dt></div>
                <div><dd>{{ n.currentStreak }}</dd><dt>Streak</dt></div>
              </dl>
              <h4 class="kb-label">Right answers per quiz</h4>
              <ol class="bars">
                @for (count of n.distribution; track $index) {
                  <li><span>{{ $index }}</span><i [style.width.%]="bar(n.distribution, count)" [class.zero]="count === 0">{{ count }}</i></li>
                }
              </ol>
              <p class="fine">Daily quizzes only. Best streak {{ n.bestStreak }}.</p>
            } @else {
              <p class="fine">Quiz stats could not be loaded.</p>
            }
            <span class="set-no" aria-hidden="true">No. {{ games().length + 1 }}</span>
          </li>
        </ul>
      }
      <p class="fine foot">
        Daily puzzles only; practice rounds never count. There are no accounts, so your record lives with this browser:
        another device, or clearing this site's data, starts a fresh one.
      </p>
    }
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .hero { padding: 4px 0 26px; max-width: 720px; }
    .kicker { margin: 0 0 8px; color: var(--accent); font-size: var(--fs-sm); font-weight: 700; text-transform: uppercase; letter-spacing: .18em; }
    h1 { margin: 0; font: 400 clamp(30px, 6vw, 48px)/1.1 var(--display); }
    .script {
      display: inline-block; font: 400 1.3em/1 var(--script); color: var(--red); white-space: nowrap;
      text-shadow: 1.5px 1.5px 0 var(--cream), 3px 3px 0 var(--navy); transform: rotate(-3deg);
    }
    .lede { color: var(--muted); font-size: var(--fs-lg); margin: 14px 0 0; }
    .state { margin: 40px 0; text-align: center; font-size: var(--fs-lg); }
    .state.loading { margin: 0; }
    .state.loading .kb-skeleton { height: 320px; border-radius: var(--radius-lg); }

    /* Each panel is a card from the home page's set: trim outside, a cream gap, then a navy line. */
    .card {
      position: relative; padding: 20px 20px 22px; min-width: 0;
      background: var(--surface); border: 6px solid var(--trim); border-radius: var(--radius-lg);
      box-shadow: inset 0 0 0 2px var(--cream), inset 0 0 0 4px var(--navy), var(--card-lift);
    }
    .head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 4px 12px; margin-bottom: 12px; }
    .head h2, .head h3 { margin: 0; font: 400 var(--fs-xl)/1.15 var(--display); }
    .fav { color: var(--muted); }
    .section { margin: 34px 0 14px; font: 400 var(--fs-xl)/1.15 var(--display); }

    /* The stat line from the back of a card: a navy heading row over the numbers, as in each game's dialog. */
    .line {
      display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); margin: 0 0 14px; overflow: hidden;
      border: 2px solid var(--navy); border-radius: var(--radius-sm); background: var(--cream);
    }
    .line div { display: flex; flex-direction: column-reverse; text-align: center; min-width: 0; }
    .line div + div { border-left: 2px solid var(--navy); }
    .line dd { margin: 0; padding: 9px 2px 8px; font: 400 var(--fs-xl)/1.1 var(--display); }
    .line div:nth-child(even) dd { background: var(--surface-2); }
    .line dt {
      padding: 4px 2px 3px; background: var(--navy); color: var(--cream);
      font-size: var(--fs-xs); font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
    }
    .overall .line dd { font-size: clamp(23px, 5vw, 32px); padding: 12px 2px 10px; }

    .gold { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 16px; color: var(--muted); font-size: var(--fs-sm); line-height: 1.3; }
    .chip {
      flex: none; width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center;
      background: var(--mustard); color: var(--mustard-ink); border: 2px solid var(--mustard-ink); font-size: var(--fs-xs); line-height: 1;
    }
    .error { margin: 0 0 12px; color: var(--bad); font-size: var(--fs-sm); }
    .empty { margin: 4px 0 14px; font-size: var(--fs-base); }

    .recent { list-style: none; margin: 6px 0 0; padding: 0; }
    .recent li {
      display: grid; grid-template-columns: 58px minmax(0, 1fr) auto; gap: 4px 10px; align-items: baseline;
      padding: 8px 2px; border-bottom: 1px solid var(--tan);
    }
    .recent li:last-child { border-bottom: 0; }
    .date { color: var(--muted); font-size: var(--fs-sm); white-space: nowrap; }
    .what { min-width: 0; overflow-wrap: anywhere; }
    .what a { text-underline-offset: 3px; }
    .lg {
      display: inline-block; margin-left: 4px; padding: 0 5px; border: 1.5px solid var(--navy); border-radius: var(--radius-sm);
      font-size: var(--fs-2xs); font-weight: 700; letter-spacing: .06em; vertical-align: 1px;
    }
    .recent em { font-style: normal; font-weight: 700; font-size: var(--fs-sm); text-align: right; }
    .recent .won { color: var(--ok); }
    .recent .lost { color: var(--bad); }
    /* On a phone the outcome drops under the game rather than squeezing it. */
    @media (max-width: 480px) {
      .recent li { grid-template-columns: 52px minmax(0, 1fr); }
      .recent em { grid-column: 2; text-align: left; }
    }

    /* Two cards across on a wide screen; with an odd number of games the last runs the full width rather than standing alone. */
    .games { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 26px 18px; }
    .games > li:last-child:nth-child(odd) { grid-column: 1 / -1; }
    @media (max-width: 760px) { .games { grid-template-columns: minmax(0, 1fr); } }
    .game .head .kb-link { padding: 4px 2px; }

    .split { width: 100%; border-collapse: collapse; font-size: var(--fs-sm); font-variant-numeric: tabular-nums; }
    .split th, .split td { padding: 6px 4px; text-align: right; border-bottom: 1px solid var(--tan); }
    .split th:first-child { text-align: left; }
    .split thead th { font-size: var(--fs-2xs); font-weight: 700; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); border-bottom: 2px solid var(--navy); }
    .split tbody th { font-weight: 700; white-space: nowrap; }
    .split tr.none td, .split tr.none th { color: var(--muted); font-weight: 500; }

    h4.kb-label { margin: 0 0 6px; }
    .bars { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
    .bars li { display: grid; grid-template-columns: 14px 1fr; align-items: center; gap: 8px; font-weight: 700; }
    .bars i {
      min-width: 26px; padding: 1px 7px; border-radius: var(--radius-sm); background: var(--navy); color: var(--cream);
      font-style: normal; font-size: var(--fs-sm); text-align: right;
    }
    .bars .zero { background: var(--miss); color: var(--miss-ink); }

    .fine { margin: 12px 0 0; color: var(--muted); font-size: var(--fs-sm); }
    .foot { margin-top: 28px; }
    .set-no {
      position: absolute; right: 16px; bottom: -13px; padding: 2px 7px 1px; border: 2px solid var(--trim); border-radius: var(--radius-sm);
      background: var(--surface); color: var(--navy); font: 400 var(--fs-xs)/1.2 var(--display); letter-spacing: .06em;
    }

    @media (max-width: 500px) {
      .hero { padding: 0 0 18px; }
      .kicker { font-size: var(--fs-xs); margin-bottom: 6px; }
      .lede { font-size: var(--fs-md); margin-top: 10px; }
      .card { padding: 16px 14px 20px; }
      .split { font-size: var(--fs-sm); }
      .split th, .split td { padding: 6px 2px; }
    }
    @media (max-width: 360px) {
      .head h2, .head h3 { font-size: var(--fs-lg); }
      .line dt { font-size: var(--fs-2xs); letter-spacing: .02em; }
      .line dd, .overall .line dd { font-size: var(--fs-lg); }
      .split thead th { letter-spacing: 0; }
    }
  `,
})
export class Stats {
  private readonly api = inject(GameApi);

  // Undefined while loading; null once a request has failed.
  private readonly daily = signal<GameStats[] | null | undefined>(undefined);
  private readonly history = signal<HistoryEntry[] | null | undefined>(undefined);
  protected readonly numbers = signal<NumbersStats | null | undefined>(undefined);
  private readonly lengths = signal<Record<WordLength, LengthStats> | null>(null);

  protected readonly loading = computed(() => this.daily() === undefined || this.history() === undefined || this.numbers() === undefined);
  protected readonly failed = computed(() => this.daily() === null || this.history() === null || this.numbers() === null);

  /** Letter Jacket first, as on the home page, then the daily player games. */
  protected readonly games = computed<GameSummary[]>(() => {
    const lengths = this.lengths();
    const daily = this.daily() ?? [];
    return [...(lengths ? [letterJacket(lengths, daily.find((s) => s.game === 'letter-jacket'))] : []), ...playerGames(daily)];
  });
  protected readonly whole = computed(() => overall(this.games(), this.numbers() ?? null, this.daily() ?? [], this.lengths()));
  protected readonly recent = computed(() => recentResults(this.history() ?? [], this.numbers() ?? null));
  protected readonly fastest = computed(() => {
    const times = WORD_LENGTHS.map((l) => this.lengths()?.[l].fastestSolveMs).filter((t): t is number => typeof t === 'number');
    return times.length ? formatTime(Math.min(...times)) : null;
  });

  constructor() {
    this.load();
  }

  protected load(): void {
    this.daily.set(undefined);
    this.history.set(undefined);
    this.numbers.set(undefined);
    this.lengths.set(Object.fromEntries(WORD_LENGTHS.map((l) => [l, getStats(l)])) as Record<WordLength, LengthStats>);
    this.api.stats().subscribe({ next: (s) => this.daily.set(s), error: () => this.daily.set(null) });
    this.api.history().subscribe({ next: (h) => this.history.set(h), error: () => this.history.set(null) });
    this.api.numbersStats().subscribe({ next: (n) => this.numbers.set(n), error: () => this.numbers.set(null) });
  }

  protected rate = winRate;
  protected readonly date = shortDate;
  protected trim(slug: string): string {
    return TRIM[slug] ?? 'var(--navy)';
  }
  protected pct(value: number | null): string {
    return value === null ? '–' : `${value}%`;
  }
  protected bar(distribution: number[], count: number): number {
    return Math.round((count / Math.max(...distribution, 1)) * 100);
  }
}
