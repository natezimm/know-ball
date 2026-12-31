import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, TemplateRef, afterRenderEffect, booleanAttribute, computed, contentChild, effect, inject, input, signal, viewChild, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ArchiveEntry, GameApi, GameState, GameStats, LEAGUE_NAMES, League, dailyLink, isHint, isMiss } from '../../core/game-api';
import { firstVisit } from '../../core/first-visit';
import { GameStore } from '../../core/game-store';
import { missHeadline, pointsHeadline, shareHeadline, shareText } from '../../core/share';
import { Avatar } from '../avatar/avatar';
import { Countdown } from '../countdown/countdown';
import { NextGame } from '../next-game/next-game';
import { PlayerSearch } from '../player-search/player-search';
import { Tilt } from '../tilt/tilt';
import { TodayRail } from '../today-rail/today-rail';

const NOTICE_MS = 3500;

/** A mouse or trackpad, where focusing a text box does not open an on-screen keyboard. */
function finePointer(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(pointer: fine)').matches;
}

/** Nothing has focus that moving it would interrupt: no control in use and no dialog open. */
function atRest(): boolean {
  const active = document.activeElement;
  return (!active || active === document.body) && !document.querySelector('dialog[open]');
}

/**
 * The frame around every daily game: title bar with the puzzle number, help, stats and the
 * archive; the result once the game is over; and the guess box at the top, under the title, where a phone keyboard cannot cover it.
 * The game itself is projected in. Its `#help` template goes in the how-to-play dialog, and on the page when there is
 * no puzzle to show; content marked `answer` sits under the answer's name.
 */
@Component({
  selector: 'app-game-shell',
  imports: [Avatar, Countdown, DatePipe, NextGame, NgTemplateOutlet, PlayerSearch, RouterLink, Tilt, TodayRail],
  template: `
    <div class="layout">
    <section class="game" [style.--trim]="trim()" [attr.aria-label]="name()">
      <header class="top kb-game-top">
        <h1 class="kb-wordmark" [attr.aria-label]="name()">{{ wordmark() || name() }}</h1>
        <div class="actions kb-icons">
          <button type="button" class="kb-icon" aria-label="How to play" title="How to play" (click)="open(helpDialog)">?</button>
          <button type="button" class="kb-icon" aria-label="Statistics" title="Statistics" (click)="openStats()">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14V8h3v6zm4.5 0V2h3v12zM11 14V5h3v9z" /></svg>
          </button>
          <button type="button" class="kb-icon" aria-label="Past puzzles" title="Past puzzles and practice" (click)="openArchive()">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 1h2v2h4V1h2v2h2v12H2V3h2zm8 6H4v6h8zM5.5 8.5h2v2h-2z" fill-rule="evenodd" />
            </svg>
          </button>
        </div>
      </header>

      @if (leagues().length > 1) {
        <nav class="leagues" aria-label="League">
          @for (l of leagues(); track l) {
            <a class="kb-tap" [routerLink]="dailyLink(store.game(), l)" [class.on]="store.league() === l" [attr.aria-current]="store.league() === l ? 'page' : null">{{ leagueNames[l] }}</a>
          }
        </nav>
      }

      @if (intro && (store.phase() === 'error' || store.phase() === 'unavailable')) {
        <p class="intro">{{ intro }}</p>
      }

      @switch (store.phase()) {
        @case ('loading') {
          <!-- The shape of a game board, so nothing jumps when the puzzle lands. -->
          <div class="state loading" role="status">
            <span class="visually-hidden">Loading the puzzle…</span>
            <span class="kb-skeleton bar" aria-hidden="true"></span>
            @for (row of [1, 2, 3, 4]; track row) {
              <span class="kb-skeleton row" aria-hidden="true"></span>
            }
          </div>
        }
        @case ('error') {
          <div class="state" role="alert">
            <p>The puzzle could not be loaded.</p>
            <button type="button" class="kb-btn primary" (click)="store.retry()">Try again</button>
          </div>
        }
        @case ('unavailable') {
          <div class="state">
            <p>{{ store.reason() }}</p>
            <a class="kb-btn" routerLink="/">All games</a>
            <!-- No daily means the game could not make one today, and a practice round is made the same way, so it is
                 offered only beside a past puzzle that was not found. -->
            @if (practice() && !store.forToday()) {
              <button type="button" class="kb-btn" [disabled]="store.busy()" (click)="startPractice()">Practice round</button>
            }
          </div>
        }
        @case ('ready') {
          @let s = store.state()!;
          <div class="meta kb-meta">
            <span class="kb-label">
              @if (s.practice) {
                Practice round
              } @else {
                No. {{ s.number }} · {{ s.date | date: 'EEE, MMM d' }}
              }
            </span>
            <span class="dots kb-dots" role="img" [attr.aria-label]="dotsLabel(s)">
              @for (g of dots(); track $index) {
                <i [class]="g"></i>
              }
            </span>
          </div>

          @if (!store.over() && !ordering()) {
            <div class="guess">
              <!-- A points game takes its guesses on its own board; the notice still shows here. -->
              @if (points() === null && !taps()) {
                <app-player-search
                  label="Guess a player"
                  [placeholder]="placeholder(s)"
                  [includeInactive]="includeInactive()" [puzzleId]="s.puzzleId" [league]="s.league ?? 'nba'"
                  [disabled]="store.busy()"
                  (selected)="store.guess($event.id)"
                />
              }
              <!-- Help for a player who is stuck: a hint that spends a guess, and a way to see the answer. -->
              @if (canHint(s) || giveUp()) {
                <div class="assist">
                  @if (canHint(s)) {
                    <button type="button" class="kb-btn hint-btn" [disabled]="store.busy()" aria-describedby="shell-hint-cost" (click)="store.hint()">{{ hint() }}</button>
                    <span id="shell-hint-cost" class="cost">{{ limitsMisses() ? 'Costs a miss' : 'Uses a guess' }}</span>
                  }
                  @if (giveUp()) {
                    <button type="button" class="kb-link give-up" [disabled]="store.busy()" (click)="open(giveUpDialog)">Show answer</button>
                  }
                </div>
              }
              <!-- Right under the box the player just used, over the top of the board rather than the title. -->
              @if (store.notice(); as notice) {
                <p class="kb-toast below" role="status">{{ notice }}</p>
              }
            </div>
          }

          @if (s.practice && !store.over()) {
            <nav class="modes" aria-label="Game mode">
              <a class="kb-btn" [routerLink]="dailyLink(s.game, s.league)" [attr.aria-disabled]="store.busy()" (click)="store.busy() && $event.preventDefault()">Today's puzzle</a>
            </nav>
          }

          @if (store.over()) {
            <div #result tabindex="-1" class="result kb-result" kbTilt [class.won]="s.status === 'won'" [attr.data-tier]="tier(s)" [attr.data-stamp]="stamp(s)" [class.bare]="!resultArt()" role="status">
              <i class="kb-shine" aria-hidden="true"></i>
              @if (resultArt()) {
                <app-avatar [src]="resultName() ? resultImage() : $safeNavigationMigration(s.answer?.headshotUrl)" [name]="resultName() ? resultImageName() || resultName() : (s.answer?.name ?? '')" />
              }
              <div class="who kb-result-who">
                <span class="kb-label">{{ verdict(s) }}</span>
                <strong>{{ resultName() || s.answer?.name }}</strong>
                <ng-content select="[answer]" />
              </div>
              <div class="next kb-result-next">
                <button type="button" class="kb-btn primary" (click)="share(s)">{{ shareLabel() }}</button>
                @if (practice()) {
                  <button type="button" class="kb-btn" [disabled]="store.busy()" (click)="startPractice()">Practice round</button>
                }
                @if (!s.nextPuzzleAt) {
                  <a class="kb-btn" [routerLink]="dailyLink(s.game, s.league)">Today's puzzle</a>
                }
                <app-next-game [current]="s.game" />
                @if (s.nextPuzzleAt) {
                  <span class="count kb-result-count">Next puzzle in <app-countdown [until]="s.nextPuzzleAt" (done)="store.load(s.game, undefined, s.league)" /></span>
                }
              </div>
            </div>
          }

          <ng-content />

        }
      }

      @if (rules(); as help) {
        @if (store.phase() === 'error' || store.phase() === 'unavailable') {
          <!-- Without a puzzle the page is still about the game. Crawlers, kept off /api/, always see it this way. -->
          <div class="kb-rules">
            <h2>How to play</h2>
            <ng-container [ngTemplateOutlet]="help" />
          </div>
        }
      }

      @if (store.notice() && (!store.state() || store.over() || ordering())) {
        <p class="kb-toast" role="status">{{ store.notice() }}</p>
      }
    </section>
      <!-- On a wide screen, today's other puzzles sit beside the board. -->
      <app-today-rail [current]="railKey()" [refresh]="store.over()" />
    </div>

    <dialog #giveUpDialog class="kb-dialog" aria-labelledby="shell-give-up-title" (click)="closeOnBackdrop($event)">
      <div class="kb-dialog-head">
        <h2 id="shell-give-up-title">Show the answer?</h2>
        <button type="button" class="kb-close" aria-label="Close" (click)="shut(giveUpDialog)">×</button>
      </div>
      <p>
        @if (store.state()?.practice) {
          This ends the round as a loss. Practice rounds never count toward your stats.
        } @else {
          This ends the round as a loss: it counts as played, not won, and ends your streak.
        }
      </p>
      <div class="confirm">
        <button type="button" class="kb-btn primary" (click)="shut(giveUpDialog); store.giveUp()">Show the answer</button>
        <button type="button" class="kb-btn" (click)="shut(giveUpDialog)">Keep playing</button>
      </div>
    </dialog>

    <dialog #helpDialog class="kb-dialog" aria-labelledby="shell-help-title" (click)="closeOnBackdrop($event)">
      <div class="kb-dialog-head">
        <h2 id="shell-help-title">How to play</h2>
        <button type="button" class="kb-close" aria-label="Close" (click)="helpDialog.close()">×</button>
      </div>
      <div class="help"><ng-container [ngTemplateOutlet]="rules() ?? null" /></div>
      <p class="fine">
        A new puzzle arrives at midnight Eastern. Your progress is saved in this browser.
        @if (practice()) { Practice rounds, under Past puzzles, never count toward your stats. }
      </p>
    </dialog>

    <dialog #statsDialog class="kb-dialog" aria-labelledby="shell-stats-title" (click)="closeOnBackdrop($event)">
      <div class="kb-dialog-head">
        <h2 id="shell-stats-title">Statistics</h2>
        <button type="button" class="kb-close" aria-label="Close" (click)="statsDialog.close()">×</button>
      </div>
      @if (stats(); as st) {
        <dl class="stats">
          <div><dd>{{ st.played }}</dd><dt>Played</dt></div>
          <div><dd>{{ winRate(st) }}%</dd><dt>Win %</dt></div>
          <div><dd>{{ st.currentStreak }}</dd><dt>Streak</dt></div>
          <div><dd>{{ st.bestStreak }}</dd><dt>Best</dt></div>
        </dl>
        @if (points() !== null) {
          <!-- A points game counts wins by points, best first, from a perfect score down to the least that wins. -->
          <h3 class="kb-label">Points in a win</h3>
          <ol class="bars">
            @for (row of pointRows(st); track row.points) {
              <li>
                <span>{{ row.points }}</span>
                <i [style.width.%]="barWidth(st, row.count)" [class.zero]="row.count === 0">{{ row.count }}</i>
              </li>
            }
          </ol>
        } @else {
          <h3 class="kb-label">{{ limitsMisses() ? 'Misses in a solve' : ordering() ? 'Tries to solve' : 'Guesses to solve' }}</h3>
          <ol class="bars">
            @for (count of st.distribution; track $index) {
              <li>
                <span>{{ limitsMisses() ? $index : $index + 1 }}</span>
                <i [style.width.%]="barWidth(st, count)" [class.zero]="count === 0">{{ count }}</i>
              </li>
            }
          </ol>
        }
        <p class="fine">Daily puzzles only. Practice rounds are not counted, and a past puzzle counts toward wins but not your streak.</p>
        <a class="kb-btn all-stats" routerLink="/stats" (click)="statsDialog.close()">All your stats</a>
      } @else {
        <p role="status">{{ dialogError() || 'Loading…' }}</p>
      }
    </dialog>

    <dialog #archiveDialog class="kb-dialog" aria-labelledby="shell-archive-title" (click)="closeOnBackdrop($event)">
      <div class="kb-dialog-head">
        <h2 id="shell-archive-title">Past puzzles</h2>
        <button type="button" class="kb-close" aria-label="Close" (click)="archiveDialog.close()">×</button>
      </div>
      @if (practice() && !store.state()?.practice) {
        <div class="practice">
          <button type="button" class="kb-btn" [disabled]="store.busy()" (click)="archiveDialog.close(); startPractice()">Practice round</button>
          <span>A random puzzle that never counts toward your stats. Today's game stays where you left it.</span>
        </div>
      }
      @if (archive(); as entries) {
        <p class="fine">A past puzzle counts toward your wins, but only puzzles played on their own day keep a streak going.</p>
        <ol class="archive">
          @for (entry of entries; track entry.puzzleId) {
            <li>
              <a [routerLink]="['/', store.game(), 'puzzle', entry.puzzleId]" (click)="archiveDialog.close()">
                <b>No. {{ entry.number }}</b>
                <span>{{ entry.date | date: 'MMM d' }}</span>
                <em [class]="entry.status">{{ archiveLabel(entry) }}</em>
              </a>
            </li>
          } @empty {
            <li>No puzzles yet.</li>
          }
        </ol>
      } @else {
        <p role="status">{{ dialogError() || 'Loading…' }}</p>
      }
    </dialog>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    :host { display: block; }
    .game { max-width: 520px; min-height: calc(100dvh - 120px); margin: 0 auto; display: flex; flex-direction: column; gap: 12px; }
    /* Board and rail side by side, centred together, once there is room for both. */
    @media (min-width: 1100px) {
      .layout { display: grid; grid-template-columns: minmax(0, 520px) 280px; justify-content: center; align-items: start; gap: var(--space-8); }
      .layout .game { margin: 0; }
    }

    .guess { position: relative; }
    /* Under the guess box: the hint on the left with what it costs, the way out on the right. */
    .assist { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; margin-top: 8px; }
    .assist .cost { color: var(--muted); font-size: var(--fs-xs); }
    .assist .give-up { margin-left: auto; color: var(--muted); }
    .assist .give-up:hover:not(:disabled) { color: var(--bad); }
    .confirm { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
    .modes { display: flex; }
    /* NBA or NFL: two tabs under the title, the edition on screen filled in. */
    .leagues { display: flex; gap: 6px; }
    .leagues a {
      padding: 3px 14px; border: 2px solid var(--navy); border-radius: var(--radius-pill); color: var(--navy); text-decoration: none;
      font-size: var(--fs-xs); font-weight: 700; letter-spacing: .08em;
    }
    .leagues a:hover { background: var(--surface-2); }
    .leagues a.on { background: var(--navy); color: var(--cream); }
    .practice { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; padding: 10px 12px; border: 2px dashed var(--navy); border-radius: var(--radius-sm); }
    .practice span { color: var(--muted); font-size: var(--fs-sm); line-height: 1.3; }
    /* On a narrow screen the button sits above its explanation rather than squeezing it into a thin column. */
    @media (max-width: 420px) {
      .practice { flex-direction: column; align-items: flex-start; gap: 8px; }
    }

    .intro { margin: var(--space-4) 0 0; font-size: var(--fs-md); }
    .state { margin: 40px 0; text-align: center; font-size: var(--fs-lg); }
    .state p { margin: 0 0 14px; }
    /* "All games" and "Practice round" side by side, apart, wrapping on a narrow phone. */
    .state > .kb-btn + .kb-btn { margin-left: var(--space-2); }
    .state.loading { display: grid; gap: var(--space-2); margin: var(--space-3) 0 0; }
    .state.loading .bar { height: 54px; border-radius: var(--radius-md); }
    .state.loading .row { height: 44px; }
    .state.loading .row:nth-child(n + 4) { opacity: .7; }

    .result app-avatar { --size: 64px; }

    .help { display: grid; gap: 10px; }
    .fine { margin: 14px 0 0; color: var(--muted); font-size: var(--fs-sm); }
    .all-stats { margin-top: 14px; }
    /* The stat line from the back of a card: a navy heading row over the numbers, one ruled table. */
    .stats {
      display: grid; grid-template-columns: repeat(4, 1fr); margin: 0 0 16px; overflow: hidden;
      border: 2px solid var(--navy); border-radius: var(--radius-sm); background: var(--cream);
    }
    .stats div { display: flex; flex-direction: column-reverse; text-align: center; }
    .stats div + div { border-left: 2px solid var(--navy); }
    .stats dd { margin: 0; padding: 9px 2px 8px; font: 400 var(--fs-xl)/1.1 var(--display); }
    .stats div:nth-child(even) dd { background: var(--surface-2); }
    .stats dt {
      padding: 4px 2px 3px; background: var(--navy); color: var(--cream);
      font-size: var(--fs-xs); font-weight: 700; letter-spacing: .06em; text-transform: uppercase;
    }
    .bars { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 4px; }
    .bars li { display: grid; grid-template-columns: 14px 1fr; align-items: center; gap: 8px; font-weight: 700; }
    .bars i {
      min-width: 26px; padding: 1px 7px; border-radius: var(--radius-sm); background: var(--trim, var(--navy)); color: var(--cream);
      font-style: normal; font-size: var(--fs-sm); text-align: right; box-sizing: border-box;
    }
    .bars .zero { background: var(--miss); color: var(--miss-ink); }

    .archive { list-style: none; margin: 0; padding: 0; max-height: 55dvh; overflow-y: auto; }
    .archive a {
      display: grid; grid-template-columns: 76px 1fr auto; gap: 8px; align-items: baseline; padding: 8px 6px;
      border-bottom: 1px solid var(--tan); text-decoration: none;
    }
    .archive a:hover { background: var(--surface-2); }
    .archive span { color: var(--muted); }
    .archive em { font-style: normal; font-weight: 700; font-size: var(--fs-sm); }
    .archive .won { color: var(--ok); }
    .archive .lost { color: var(--bad); }
    .archive .new { color: var(--muted); font-weight: 500; }

    @media (max-width: 420px) {
      .result app-avatar { --size: 52px; }
    }
  `,
})
export class GameShell {
  protected readonly store = inject(GameStore);
  private readonly api = inject(GameApi);
  private readonly router = inject(Router);

  readonly name = input.required<string>();
  /** A shorter form of the name for the title, when the full one will not fit a phone. */
  readonly wordmark = input('');
  /** The game's colour from the card set: the rule under the title and the border of the result. */
  readonly trim = input('var(--navy)');
  /** Whether the guess box offers retired players. */
  readonly includeInactive = input(false, { transform: booleanAttribute });
  /** Whether a practice round can follow the daily. */
  readonly practice = input(false, { transform: booleanAttribute });
  /** The leagues this game has an edition in; with more than one, a switch sits under the title. */
  readonly leagues = input<League[]>(['nba']);
  /** The emoji rows under the headline when the result is shared. */
  readonly shareRows = input<string[]>([]);
  /**
   * For a game with several answers (Team Photo): the dots count misses, not guesses, right answers are free,
   * and the result is told by misses. Matches the API's <code>maxGuesses</code> being a miss limit there.
   */
  readonly limitsMisses = input(false, { transform: booleanAttribute });
  /** For a game played by tapping players on the board (Wrong Locker): no guess box. */
  readonly taps = input(false, { transform: booleanAttribute });
  /**
   * For a game played by putting its players in order (Draft Class): no guess box, the game draws its own controls,
   * and each guess is a try at the whole order.
   */
  readonly ordering = input(false, { transform: booleanAttribute });
  /** What the result card names when the answer is not one player: "2015–16 Golden State Warriors". */
  readonly resultName = input('');
  /** The picture beside {@link resultName}, such as a team logo. */
  readonly resultImage = input<string | null>(null);
  /**
   * For a game scored in points (Born and Raised): the points so far. Set, it takes the guess box away (the game has its
   * own controls), tells the result and the share by points out of the API's <code>maxGuesses</code>, and counts the
   * stats' wins by points.
   */
  readonly points = input<number | null>(null);
  /** The least points that win, for a points game's stats. */
  readonly winAt = input(0);
  /** The dots in place of one per guess, for a points game: "hit", "half", "miss" or "" (still to come). */
  readonly marks = input<string[] | null>(null);
  /** Who or what {@link resultImage} shows, whose initials stand in when it is missing or fails to load. */
  readonly resultImageName = input('');
  /** False for a game whose result names no one to picture (Wrong Locker): the card then has no picture. */
  readonly resultArt = input(true, { transform: booleanAttribute });
  /** What the guess box asks for, in place of the guess or miss count: "Teammate of LeBron James · 3 misses left". */
  readonly prompt = input('');
  /** The line over the result's name, in place of the shell's own: "4 links, par 3". */
  readonly verdictText = input('');
  /** Whether the player may end the round early and see the answer, as a loss. */
  readonly giveUp = input(false, { transform: booleanAttribute });
  /**
   * The hint button's label ("Skip for a clue"), shown while the game has a hint left to open; empty for none. The shell
   * keeps it off the last guess, which a hint would only throw away.
   */
  readonly hint = input('');

  protected readonly stats = signal<GameStats | null>(null);
  protected readonly archive = signal<ArchiveEntry[] | null>(null);
  protected readonly dialogError = signal('');
  protected readonly shareLabel = signal('Share');
  // Explain the edition even if the daily API is offline or excluded by robots.txt.
  protected readonly intro: string | undefined = inject(ActivatedRoute).snapshot.data['description'];
  protected readonly leagueNames = LEAGUE_NAMES;
  protected readonly dailyLink = dailyLink;
  /** The puzzle on screen, named as the side rail names today's puzzles. */
  protected readonly railKey = computed(() => this.store.league() === 'nba' ? this.store.game() : `${this.store.game()}/${this.store.league()}`);

  /** One dot per allowed guess: a miss, the winning guess, or still to come. A game that limits misses shows one per miss allowed. */
  protected readonly dots = computed(() => {
    const state = this.store.state();
    if (!state) return [];
    const marks = this.marks();
    if (marks) return marks;
    if (this.limitsMisses()) {
      const misses = state.guesses.filter(isMiss);
      return Array.from({ length: state.maxGuesses }, (_, i) => (i < misses.length ? (isHint(misses[i]) ? 'hint' : 'miss') : ''));
    }
    return Array.from({ length: state.maxGuesses }, (_, i) => {
      const guess = state.guesses[i];
      return guess ? (guess.correct ? 'hit' : isHint(guess) ? 'hint' : 'miss') : '';
    });
  });

  /** How to play, from the game. A template, because the dialog and the page can both show it. */
  protected readonly rules = contentChild<TemplateRef<unknown>>('help');
  private readonly search = viewChild(PlayerSearch);
  private readonly help = viewChild<ElementRef<HTMLDialogElement>>('helpDialog');
  private readonly result = viewChild<ElementRef<HTMLElement>>('result');
  private readonly statsDialog = viewChild.required<ElementRef<HTMLDialogElement>>('statsDialog');
  private readonly archiveDialog = viewChild.required<ElementRef<HTMLDialogElement>>('archiveDialog');

  constructor() {
    effect((onCleanup) => {
      if (!this.store.notice()) return;
      const timer = setTimeout(() => this.store.notice.set(''), NOTICE_MS);
      onCleanup(() => clearTimeout(timer));
    });

    // A newcomer to this game gets How to play once, on today's untouched puzzle. Practice rounds and
    // past puzzles are opened on purpose by someone who already knows the game.
    afterRenderEffect(() => {
      const state = this.store.state();
      const help = this.help()?.nativeElement;
      if (!help || !state || state.practice || !state.nextPuzzleAt || state.status !== 'playing' || state.guesses.length) return;
      if (firstVisit(state.game)) this.open(help);
    });

    // With a mouse and keyboard the guess box is ready to type in as soon as a puzzle is on screen. A touch screen is
    // left alone: focusing the box there would throw the keyboard up over the puzzle before it has been read.
    afterRenderEffect(() => {
      const search = this.search();
      if (search && finePointer() && atRest()) search.focus();
    });

    // The guess that ends the game takes the guess box away, and focus with it. Put focus on the result, so the next
    // Tab reaches Share and a screen reader starts from the verdict. A finished puzzle that is only being opened is left alone.
    let playing: number | null = null;
    afterRenderEffect(() => {
      const state = this.store.state();
      const result = this.result();
      if (state && result && playing === state.puzzleId && atRest()) result.nativeElement.focus({ preventScroll: true });
      playing = state && !this.store.over() ? state.puzzleId : null;
    });
  }

  /** The guess box says where the player stands: guesses used, or in a misses game, misses left. */
  protected placeholder(state: GameState): string {
    if (this.prompt()) return this.prompt();
    if (!this.limitsMisses()) return `Guess ${state.guesses.length + 1} of ${state.maxGuesses}: type a name`;
    const left = state.maxGuesses - state.guesses.filter(isMiss).length;
    return `Name a player · ${left} ${left === 1 ? 'miss' : 'misses'} left`;
  }

  protected dotsLabel(state: GameState): string {
    const points = this.points();
    if (points !== null) return `${points} of ${state.maxGuesses} points`;
    return this.limitsMisses()
      ? `${state.guesses.filter(isMiss).length} of ${state.maxGuesses} misses used`
      : `${state.guesses.length} of ${state.maxGuesses} ${this.ordering() ? 'tries' : 'guesses'} used`;
  }

  /** A hint is offered while the game has one to give and it would not spend the last guess or miss. */
  protected canHint(state: GameState): boolean {
    if (!this.hint()) return false;
    const spent = this.limitsMisses() ? state.guesses.filter(isMiss).length : state.guesses.length;
    return spent + 1 < state.maxGuesses;
  }

  protected verdict(state: GameState): string {
    const points = this.points();
    // A points game ended early keeps its score (Both Benches), so its verdict is the score.
    if (state.gaveUp && points === null) return this.resultName() ? 'Gave up' : 'Gave up · the answer was';
    if (points !== null) return `${points} of ${state.maxGuesses} points`;
    if (this.verdictText()) return this.verdictText();
    if (this.limitsMisses()) {
      const misses = state.guesses.filter(isMiss).length;
      if (state.status !== 'won') return 'Out of misses';
      return misses === 0 ? 'Every name, no misses' : `Every name, ${misses} ${misses === 1 ? 'miss' : 'misses'}`;
    }
    if (this.ordering()) {
      if (state.status !== 'won') return 'Out of tries';
      return state.guesses.length === 1 ? 'In order on the first try' : `In order in ${state.guesses.length} tries`;
    }
    if (state.status !== 'won') return 'The answer was';
    return state.guesses.length === 1 ? 'Solved on the first guess' : `Solved in ${state.guesses.length} guesses`;
  }

  /** The finish the answer card comes up in: gold foil for a first-guess win, foil for any other win, plain for a loss. */
  protected tier(state: GameState): 'gold' | 'holo' | null {
    if (state.status !== 'won') return null;
    const points = this.points();
    if (points !== null) return points === state.maxGuesses ? 'gold' : 'holo';
    if (this.limitsMisses()) return state.guesses.some(isMiss) ? 'holo' : 'gold';
    return state.guesses.length === 1 ? 'gold' : 'holo';
  }

  protected stamp(state: GameState): string | null {
    const points = this.points();
    if (points !== null) return points === state.maxGuesses ? 'Perfect' : null;
    if (this.limitsMisses()) return state.status === 'won' && !state.guesses.some(isMiss) ? 'No misses' : null;
    return state.status === 'won' && state.guesses.length === 1 ? 'First try' : null;
  }

  protected startPractice(): void {
    this.store.practice((puzzleId) => void this.router.navigate(['/', this.store.game(), 'puzzle', puzzleId]));
  }

  protected async share(state: GameState): Promise<void> {
    const won = state.status === 'won';
    const name = state.league && state.league !== 'nba' ? `${this.name()} ${LEAGUE_NAMES[state.league]}` : this.name();
    const used = this.limitsMisses() ? state.guesses.filter(isMiss).length : state.guesses.length;
    const points = this.points();
    const headline = points !== null
      ? pointsHeadline(name, state.practice ? null : state.number, points, state.maxGuesses)
      : this.limitsMisses()
      ? missHeadline(name, state.practice ? null : state.number, used, state.maxGuesses, won)
      : shareHeadline(name, state.practice ? null : state.number, used, state.maxGuesses, won);
    const text = [headline, ...this.shareRows()].join('\n');
    const outcome = await shareText(text);
    this.shareLabel.set(outcome === 'copied' ? 'Copied' : outcome === 'failed' ? 'Could not copy' : 'Share');
    if (outcome !== 'shared') setTimeout(() => this.shareLabel.set('Share'), 2500);
  }

  protected openStats(): void {
    this.stats.set(null);
    this.dialogError.set('');
    this.open(this.statsDialog().nativeElement);
    this.api.stats().subscribe({
      next: (all) => this.stats.set(all.find((s) => s.game === this.store.game() && (s.league ?? 'nba') === this.store.league()) ?? null),
      error: () => this.dialogError.set('Your statistics could not be loaded.'),
    });
  }

  protected openArchive(): void {
    this.archive.set(null);
    this.dialogError.set('');
    this.open(this.archiveDialog().nativeElement);
    this.api.archive(this.store.game(), this.store.league()).subscribe({
      next: (entries) => this.archive.set(entries),
      error: () => this.dialogError.set('The archive could not be loaded.'),
    });
  }

  protected winRate(stats: GameStats): number {
    return stats.played ? Math.round((stats.wins / stats.played) * 100) : 0;
  }

  protected barWidth(stats: GameStats, count: number): number {
    const most = Math.max(...stats.distribution, 1);
    return Math.round((count / most) * 100);
  }

  /** A points game's wins by points, best first, down to the least that wins. */
  protected pointRows(stats: GameStats): { points: number; count: number }[] {
    return stats.distribution
      .map((count, i) => ({ points: i + 1, count }))
      .filter((row) => row.points >= this.winAt())
      .reverse();
  }

  protected archiveLabel(entry: ArchiveEntry): string {
    // A points game's list gives points; every finished day has a score.
    if (this.points() !== null && entry.status !== 'new') return entry.status === 'playing' ? `${entry.guesses} so far` : `${entry.guesses} points`;
    switch (entry.status) {
      case 'won':
        return this.limitsMisses() ? 'Solved' : `Solved in ${entry.guesses}`;
      case 'lost':
        return 'Missed';
      case 'playing':
        return this.ordering() ? `${entry.guesses} tried` : `${entry.guesses} guessed`;
      default:
        return 'Not played';
    }
  }

  protected open(dialog: HTMLDialogElement): void {
    if (dialog.open) return;
    // Older browsers and test DOMs may lack showModal.
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  protected shut(dialog: HTMLDialogElement): void {
    // Older browsers and test DOMs may lack close, as they may lack showModal.
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  /** A click on the dialog element itself, rather than its content, landed on the backdrop. */
  protected closeOnBackdrop(event: MouseEvent): void {
    const dialog = event.currentTarget as HTMLDialogElement;
    if (event.target === dialog) dialog.close();
  }
}
