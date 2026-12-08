import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { GameApi, GameSlug, GameStats, LEAGUE_NAMES, League, OTHER_LEAGUES, TodayEntry } from '../../core/game-api';
import { easternDate, nextEasternMidnight } from '../../core/games';
import { numbersStreak, numbersToday } from '../../core/numbers-today';
import { PuzzleStatus, cardStatus, quizStatus, todayPlan } from '../../core/today-plan';
import { Countdown } from '../../shared/countdown/countdown';
import { Tilt } from '../../shared/tilt/tilt';

interface GameCard {
  name: string;
  blurb: string;
  /** What kind of game it is, in a word or two, above its name. */
  kind: string;
  /** Which badge sits in the navy circle; drawn as inline SVG so it is centred whatever the font. */
  icon: 'tile' | 'clipboard' | 'jersey' | 'card' | 'photo' | 'chain' | 'trophy' | 'locker' | 'board' | 'pin' | 'chart';
  /** The play label for a game without a tracked daily puzzle. */
  play?: string;
  /** The colour of this game's card border. One theme for the site, one trim per game. */
  trim: string;
  link: string;
  /** Set for the games whose daily state the home page tracks; the others open whenever you like. */
  daily?: GameSlug;
  /** A daily that counts misses rather than guesses (Team Photo), whose today entry reports misses. */
  limitsMisses?: boolean;
  /** A daily scored in points (Born and Raised), whose today entry reports points. */
  scoresPoints?: boolean;
  /** The daily quiz, whose state for today is remembered by this browser rather than listed by the API. */
  quiz?: boolean;
}

export { cardStatus, quizStatus };

/** A daily's edition in one league: a tile on the card, with its own link. */
interface Edition {
  league: League;
  name: string;
  link: string;
  status: PuzzleStatus;
}

const COUNT_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve'];

@Component({
  selector: 'app-home',
  imports: [NgTemplateOutlet, RouterLink, Tilt, Countdown],
  template: `
    <section class="hero">
      <p class="kicker">Daily sports trivia</p>
      <h1>{{ countWord() }} ways to prove you <span class="script">know ball.</span></h1>
      <p class="lede">A new puzzle in every daily game at midnight Eastern, and Letter Jacket whenever you want it.</p>
    </section>

    <!-- Today at a glance: how many of today's puzzles are done, and the one to play next. -->
    @if (plan(); as plan) {
      <section class="today" aria-labelledby="today-title">
        <div class="today-count">
          <h2 id="today-title" class="kb-label">Today · {{ dateLabel() }}</h2>
          <p><strong>{{ plan.played }}</strong> of {{ plan.total }} played@if (bestStreak()) {<span class="today-streak"> · {{ bestStreak() }}-day streak</span>}</p>
          <span class="meter" role="progressbar" aria-label="Today's puzzles played" [attr.aria-valuenow]="plan.played" aria-valuemin="0" [attr.aria-valuemax]="plan.total">
            <i [style.width.%]="plan.total ? plan.played / plan.total * 100 : 0"></i>
          </span>
        </div>
        @if (plan.next; as next) {
          <a class="kb-btn primary today-go" [routerLink]="next.link">{{ next.status.playing ? 'Carry on' : 'Play next' }}: {{ next.title }} <span aria-hidden="true">→</span></a>
        } @else {
          <p class="today-done">All done. New puzzles in <app-countdown [until]="midnight()" (done)="rollover()" /></p>
          <a class="kb-btn today-go" routerLink="/stats">Your stats</a>
        }
      </section>
    } @else if (plan() === null && todayFailed()) {
      <section class="today failed" role="status">
        <p>Today's progress could not be loaded. The games still open below.</p>
        <button type="button" class="kb-btn" (click)="loadToday()">Try again</button>
      </section>
    } @else {
      <div class="today skeleton" aria-hidden="true"><span></span><span></span></div>
    }

    <ul class="grid" aria-label="Games">
      @for (card of cards(); track card.name; let i = $index) {
        <li class="card" kbTilt [style.--trim]="card.trim" [class.off]="!card.status.open && !card.anyEditionOpen" [class.kb-foil]="card.status.foil">
          <i class="kb-shine" [class.gold]="card.status.foil === 'gold'" aria-hidden="true"></i>
          <div class="top">
            <span class="no">{{ card.kind }}</span>
            @if (card.streak) {
              <span class="streak" [attr.aria-label]="card.streak + '-day streak'"><span aria-hidden="true">🔥</span>{{ card.streak }}</span>
            }
            <span class="glyph" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                @switch (card.icon) {
                  @case ('tile') {
                    <rect x="3.5" y="3.5" width="17" height="17" rx="2" fill="var(--mustard)" stroke="var(--cream)" />
                    <path d="M9.5 7v10h5.5" stroke="var(--navy)" stroke-width="2.4" stroke-linecap="square" stroke-linejoin="miter" />
                  }
                  @case ('clipboard') {
                    <rect x="5" y="4.5" width="14" height="16.5" rx="1.5" />
                    <path d="M9 3h6v3H9z" fill="currentColor" />
                    <path d="M8.5 10.5h1.5M12 10.5h3.5M8.5 14h1.5M12 14h3.5M8.5 17.5h1.5M12 17.5h2" />
                  }
                  @case ('jersey') {
                    <path d="M9 3.5c.5 1.4 1.6 2.2 3 2.2s2.5-.8 3-2.2l5 2.3-1.8 4.4-2.2-.9V20.5H8V9.3l-2.2.9L4 5.8z" />
                    <path d="M10.2 11h3.6l-2.4 6" stroke-width="2" />
                  }
                  @case ('card') {
                    <rect x="4.5" y="3" width="15" height="18" rx="1.5" />
                    <path d="M7.5 6.5h9" stroke="var(--mustard)" stroke-width="2.4" />
                    <path d="M7.5 11h2M11.5 11h5M7.5 14h2M11.5 14h5M7.5 17h2M11.5 17h3.5" />
                  }
                  @case ('photo') {
                    <rect x="3" y="5" width="18" height="14" rx="1.5" />
                    <circle cx="8" cy="10" r="1.6" fill="currentColor" stroke="none" />
                    <circle cx="12" cy="9.5" r="1.6" fill="var(--mustard)" stroke="none" />
                    <circle cx="16" cy="10" r="1.6" fill="currentColor" stroke="none" />
                    <path d="M5.5 16.5c.4-2 1.4-3 2.5-3s2.1 1 2.5 3M9.5 16c.4-2 1.4-3 2.5-3s2.1 1 2.5 3M13.5 16.5c.4-2 1.4-3 2.5-3s2.1 1 2.5 3" />
                  }
                  @case ('chain') {
                    <path d="M6 17.5 12 7l6 10.5" stroke-dasharray="2.2 2" />
                    <circle cx="6" cy="17.5" r="2.4" fill="currentColor" stroke="none" />
                    <circle cx="12" cy="7" r="2.4" fill="var(--mustard)" stroke="none" />
                    <circle cx="18" cy="17.5" r="2.4" fill="currentColor" stroke="none" />
                  }
                  @case ('trophy') {
                    <path d="M8 4h8v5a4 4 0 0 1-8 0z" fill="var(--mustard)" stroke="var(--cream)" />
                    <path d="M8 6H5.5c0 2.2 1.1 3.5 2.8 3.8M16 6h2.5c0 2.2-1.1 3.5-2.8 3.8" />
                    <path d="M12 13v3.5M9 20.5h6M10 17h4v3.5h-4z" />
                  }
                  @case ('locker') {
                    <rect x="4" y="3" width="7.5" height="18" rx="1" />
                    <rect x="12.5" y="3" width="7.5" height="18" rx="1" fill="var(--mustard)" />
                    <path d="M6 6.5h3.5M6 8.5h3.5M14.5 6.5h3.5M14.5 8.5h3.5" />
                    <path d="M9.5 13v2M14.5 13v2" stroke-width="2.2" />
                  }
                  @case ('board') {
                    <path d="M5 4.5h14M5 9.5h14M5 14.5h14M5 19.5h14" />
                    <rect x="4" y="7.6" width="16" height="3.8" rx="1" fill="var(--mustard)" stroke="none" />
                  }
                  @case ('pin') {
                    <path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" />
                    <circle cx="12" cy="10" r="2.4" fill="var(--mustard)" stroke="none" />
                  }
                  @case ('chart') {
                    <path d="M4 20.5h16" />
                    <rect x="5.5" y="12" width="3" height="8.5" fill="currentColor" stroke="none" />
                    <rect x="10.5" y="6" width="3" height="14.5" fill="var(--mustard)" stroke="none" />
                    <rect x="15.5" y="9.5" width="3" height="11" fill="currentColor" stroke="none" />
                  }
                }
              </svg>
            </span>
          </div>
          <h2>{{ card.name }}</h2>
          <p>{{ card.blurb }}</p>
          @if (card.leagues.length) {
            <!-- One tile per league, two to a row; with an odd number the first runs the full width, as on the grid. -->
            <div class="leagues" [class.odd]="card.leagues.length % 2">
              @for (l of card.leagues; track l.league; let first = $first) {
                @if (l.status.open) {
                  <a class="badge play league" [class.edition]="!first" [class.playing]="l.status.playing" [class.done]="l.status.done" [class.missed]="l.status.missed" [routerLink]="l.link" [attr.aria-label]="card.name + ' ' + l.name + ': ' + l.status.label">
                    <ng-container *ngTemplateOutlet="ball; context: { $implicit: l }" />
                  </a>
                } @else {
                  <span class="badge league" [class.edition]="!first">
                    <ng-container *ngTemplateOutlet="ball; context: { $implicit: l }" />
                  </span>
                }
              }
            </div>
          } @else if (card.status.open) {
            <a class="badge play" [class.playing]="card.status.playing" [class.done]="card.status.done" [class.missed]="card.status.missed" [routerLink]="card.link" [attr.aria-label]="card.name + ': ' + card.status.label">{{ card.status.label }}</a>
          } @else {
            <span class="badge">{{ card.status.label }}</span>
          }
          <span class="set-no" aria-hidden="true">No. {{ i + 1 }}</span>
        </li>
      }
    </ul>

    <!-- A league's tile: its ball (never its logo) and name, then where you are in today's puzzle. -->
    <ng-template #ball let-l>
      <span class="lg">
        <svg class="ball" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="var(--navy)" stroke-width="1.5" stroke-linecap="round">
          <circle cx="12" cy="12" r="11.8" fill="var(--cream)" stroke="none" />
          @switch (l.league) {
            @case ('nba') {
              <circle cx="12" cy="12" r="9.5" fill="var(--ball-basketball)" />
              <path d="M2.5 12h19M12 2.5v19M5.6 5c2.7 2.6 2.7 11.4 0 14M18.4 5c-2.7 2.6-2.7 11.4 0 14" stroke-width="1.2" />
            }
            @case ('nfl') {
              <g transform="rotate(-38 12 12)">
                <ellipse cx="12" cy="12" rx="10.2" ry="6.2" fill="var(--ball-football)" />
                <path d="M4.6 9.6v4.8M19.4 9.6v4.8" stroke="var(--bar-ink)" stroke-width="1.3" />
                <path d="M8.6 12h6.8M10 10.6v2.8M12 10.6v2.8M14 10.6v2.8" stroke="var(--bar-ink)" stroke-width="1.2" />
              </g>
            }
            @case ('mlb') {
              <circle cx="12" cy="12" r="9.5" fill="var(--ball-baseball)" />
              <path d="M6.4 4.6c2.6 2 3.6 4.5 3.6 7.4s-1 5.4-3.6 7.4M17.6 4.6c-2.6 2-3.6 4.5-3.6 7.4s1 5.4 3.6 7.4" stroke="var(--ball-stitch)" stroke-width="1.3" stroke-dasharray="1.5 1.3" />
            }
            @case ('nhl') {
              <path d="M2.8 10.2v3.6c0 2.3 4.1 4.2 9.2 4.2s9.2-1.9 9.2-4.2v-3.6" fill="var(--ball-puck)" />
              <ellipse cx="12" cy="10.2" rx="9.2" ry="4.2" fill="var(--ball-puck-top)" />
            }
          }
        </svg>
        {{ l.name }}
      </span>
      <!-- A long status breaks after its dot, not inside "3 of 8". -->
      <span class="st">@for (part of l.status.label.split(' · '); track $index; let last = $last, count = $count) {<span [class.nw]="count > 1">{{ part }}{{ last ? '' : ' ·' }}</span>{{ last ? '' : ' ' }}}</span>
    </ng-template>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    .hero { padding: 12px 0 34px; max-width: 720px; }
    .kicker { margin: 0 0 10px; color: var(--accent); font-size: var(--fs-sm); font-weight: 700; text-transform: uppercase; letter-spacing: .18em; }
    h1 { margin: 0; font: 400 clamp(32px, 6vw, 54px)/1.1 var(--display); }
    .script {
      display: inline-block; font: 400 1.3em/1 var(--script); color: var(--red); white-space: nowrap;
      text-shadow: 1.5px 1.5px 0 var(--cream), 3px 3px 0 var(--navy); transform: rotate(-3deg);
    }
    .lede { color: var(--muted); font-size: var(--fs-lg); margin: 18px 0 0; }
    /* On a phone the games come first: a shorter welcome, so the second card shows without scrolling. */
    @media (max-width: 500px) {
      .hero { padding: 0 0 20px; }
      .kicker { margin-bottom: 6px; font-size: var(--fs-xs); }
      .lede { font-size: var(--fs-md); margin-top: 10px; }
    }

    /* The scoreboard above the grid: navy like the header, with the day's count and the one red button on the page. */
    .today {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3) var(--space-6);
      margin: 0 0 var(--space-7); padding: var(--space-4) var(--space-5); min-height: 92px;
      background: var(--bar-bg); color: var(--bar-ink); border-radius: var(--radius-lg);
      box-shadow: inset 0 0 0 2px var(--navy), inset 0 0 0 4px var(--cream), var(--card-lift); --focus: var(--mustard);
    }
    .today-count { display: grid; gap: var(--space-1); flex: 1 1 240px; }
    .today h2 { margin: 0; color: var(--mustard); font: 700 var(--fs-xs)/1.2 var(--font); letter-spacing: .1em; }
    .today p { flex: none; margin: 0; color: var(--bar-ink); font-size: var(--fs-lg); line-height: 1.3; }
    .today strong { font: 400 var(--fs-2xl)/1 var(--display); }
    .today-streak { color: rgb(246 236 210 / .8); font-size: var(--fs-md); }
    .meter { display: block; height: 8px; max-width: 360px; border-radius: var(--radius-pill); background: rgb(246 236 210 / .2); overflow: hidden; }
    .meter i { display: block; height: 100%; background: var(--mustard); border-radius: inherit; transition: width var(--dur-slow) var(--ease-out); }
    .today .kb-btn { padding: 10px 18px; font-size: var(--fs-sm); border-color: var(--bar-ink); }
    .today .kb-btn:not(.primary) { background: transparent; color: var(--bar-ink); }
    .today .kb-btn:not(.primary):hover { background: rgb(246 236 210 / .12); }
    .today-done { font-size: var(--fs-md) !important; }
    .today.failed p { font-size: var(--fs-md); }
    /* Holds the strip's place while today's progress loads, so the grid does not jump. */
    .today.skeleton { justify-content: flex-start; flex-direction: column; align-items: flex-start; }
    .today.skeleton span { display: block; height: 14px; width: 40%; border-radius: var(--radius-pill); background: rgb(246 236 210 / .18); animation: kb-pulse 1.2s ease-in-out infinite alternate; }
    .today.skeleton span + span { width: 24%; height: 10px; }
    @media (max-width: 500px) {
      .today { margin-bottom: var(--space-6); padding: var(--space-4); }
      .today-go { flex: 1 1 100%; text-align: center; white-space: normal; }
    }

    /* Three across on a wide screen, on a six-column track so the end of the grid can share out the width. Every row
       is full: two left over run half width each, and one left over turns the last four into two rows of two. */
    .grid {
      list-style: none; margin: 0; padding: 0;
      display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 22px 18px;
    }
    @media (min-width: 761px) {
      .grid > .card { grid-column: span 2; }
      .grid > .card:nth-child(3n+1):nth-last-child(2),
      .grid > .card:nth-child(3n+1):nth-last-child(2) ~ .card,
      .grid > .card:nth-child(3n+1):nth-last-child(4),
      .grid > .card:nth-child(3n+1):nth-last-child(4) ~ .card { grid-column: span 3; }
    }
    /* Two across on a tablet. With an odd number of games the first card runs the full width, so no card sits alone. */
    @media (max-width: 760px) {
      .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .grid > .card:first-child:nth-last-child(odd) { grid-column: 1 / -1; min-height: 0; }
    }
    @media (max-width: 500px) {
      .grid { grid-template-columns: minmax(0, 1fr); gap: 20px; }
      .grid > .card { min-height: 0; padding: 16px 16px 18px; gap: 4px; }
      .grid h2 { margin-top: 2px; }
    }
    /* Each game is a card from the same set: trim colour outside, then a cream gap and a navy line. */
    .card {
      position: relative; isolation: isolate; min-height: 220px; padding: 22px 20px 20px; display: flex; flex-direction: column; gap: 6px;
      background: var(--surface); border: 6px solid var(--trim); border-radius: var(--radius-lg);
      box-shadow: inset 0 0 0 2px var(--cream), inset 0 0 0 4px var(--navy), var(--card-lift);
      transition: transform var(--dur-fast) ease, box-shadow var(--dur-fast) ease;
    }
    .card.off { opacity: .75; }
    .top { display: flex; align-items: center; justify-content: space-between; }
    .no { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: .12em; color: var(--muted); }
    .streak { margin-left: auto; margin-right: 8px; font-weight: 700; font-size: var(--fs-sm); }
    .glyph {
      width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center;
      background: var(--navy); color: var(--cream); box-shadow: 0 0 0 2px var(--cream), 0 0 0 4px var(--trim);
    }
    .glyph svg { display: block; }
    h2 { margin: 8px 0 0; font: 400 var(--fs-lg)/1.15 var(--display); }
    p { margin: 0; flex: 1; color: var(--muted); font-size: var(--fs-md); line-height: 1.3; }
    .badge {
      align-self: flex-start; margin-top: 10px; padding: 3px 12px; border: 2px solid var(--navy); border-radius: var(--radius-pill);
      font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: .06em;
    }
    /* Tiles are quiet: red belongs to the one "Play next" button above the grid. Colour on a tile means a state. */
    .badge.play { background: var(--surface); color: var(--navy); text-decoration: none; transition: background-color var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out); }
    .badge.play:hover { background: var(--surface-2); }
    .badge.play.playing { background: var(--close); color: var(--close-ink); }
    /* A game with editions in other leagues shows a tile for each league, two to a row. */
    .leagues { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 12px; }
    .badge.league {
      margin: 0; align-self: stretch; min-height: 50px; padding: 5px 6px 6px; border-radius: var(--radius-lg);
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px;
      text-align: center; letter-spacing: .04em; box-shadow: 2px 2px 0 var(--navy);
    }
    a.badge.league:hover { transform: translate(-1px, -1px); box-shadow: 3px 3px 0 var(--navy); }
    a.badge.league:active { transform: translate(2px, 2px); box-shadow: 0 0 0 var(--navy); }
    .league .lg { display: inline-flex; align-items: center; gap: 6px; font: 400 var(--fs-sm)/1 var(--display); letter-spacing: .06em; }
    .league .ball { flex: none; display: block; }
    .league .st { line-height: 1.15; text-wrap: balance; }
    .league .nw { white-space: nowrap; }
    /* An odd one out runs the full width with its ball, name and status on one line. */
    .leagues.odd > :first-child { grid-column: 1 / -1; flex-direction: row; gap: 10px; }
    /* The first league's link covers the card; each other league is a link of its own above it. */
    .badge.edition { position: relative; z-index: 4; }
    .badge.play.edition::after { inset: 0; z-index: auto; border-radius: var(--radius-lg); }
    .badge.done { background: var(--ok); color: var(--ok-ink); }
    /* A miss is finished too, but it doesn't wear a solve's green. */
    .badge.done.missed { background: var(--miss); color: var(--miss-ink); }
    /* Stretch the link over the whole card so the card itself is the tap target. */
    .badge.play::after { content: ""; position: absolute; inset: 0; z-index: 3; border-radius: var(--radius-sm); }
    /* The card's number in the set, on a tab that breaks the bottom border. */
    .set-no {
      position: absolute; right: 16px; bottom: -13px; padding: 2px 7px 1px; border: 2px solid var(--trim); border-radius: var(--radius-sm);
      background: var(--surface); color: var(--navy); font: 400 var(--fs-xs)/1.2 var(--display); letter-spacing: .06em;
    }
    .card:has(.play):hover { transform: translateY(-3px) rotate(-.6deg); }
    /* With a mouse the card turns toward the pointer and lifts off the table. */
    .card:has(.play).tilting {
      transform: perspective(800px) rotateX(var(--rx)) rotateY(var(--ry)) translateY(-4px);
      box-shadow: inset 0 0 0 2px var(--cream), inset 0 0 0 4px var(--navy), 6px 12px 0 rgb(29 43 83 / .14);
      transition: box-shadow var(--dur-fast) ease;
    }

    @media (prefers-reduced-motion: reduce) {
      .card { transition: none; }
      .card:has(.play):hover, .card:has(.play).tilting { transform: none; }
      .today.skeleton span { animation: none; }
    }
  `,
})
export class Home {
  /** The games, in the order the home page shows them. */
  private readonly games: GameCard[] = [
    { name: 'Letter Jacket', kind: 'Word game', link: '/letter-jacket', icon: 'tile', trim: 'var(--red)', blurb: 'Six guesses to find a sports word of 4, 5 or 6 letters.' },
    {
      name: 'Scouting Report', kind: 'Daily', link: '/scouting-report', daily: 'scouting-report', icon: 'clipboard', trim: 'var(--teal)',
      blurb: 'Guess the player in 8 tries with team, position, height, age and number clues.',
    },
    {
      name: 'Career Path', kind: 'Daily', link: '/career-path', daily: 'career-path', icon: 'jersey', trim: 'var(--mustard)',
      blurb: 'Every team they played for, in order. Who is it?',
    },
    {
      name: 'Back of the Card', kind: 'Daily', link: '/back-of-the-card', daily: 'back-of-the-card', icon: 'card', trim: 'var(--gold)',
      blurb: "Every season's stats from a player's card, with the name blacked out. Who is it?",
    },
    {
      name: 'Team Photo', kind: 'Daily', link: '/team-photo', daily: 'team-photo', icon: 'photo', trim: 'var(--red)', limitsMisses: true,
      blurb: 'A blank team photo of a Finals, Super Bowl, World Series or Stanley Cup Final team. Name the starters before your fourth miss.',
    },
    {
      name: 'Pass It On', kind: 'Daily', link: '/pass-it-on', daily: 'pass-it-on', icon: 'chain', trim: 'var(--teal)', limitsMisses: true,
      blurb: 'Get from one player to another by naming teammates, one link at a time.',
    },
    {
      name: 'Trophy Room', kind: 'Daily', link: '/trophy-room', daily: 'trophy-room', icon: 'trophy', trim: 'var(--gold)', limitsMisses: true,
      blurb: "One season's trophy shelf. Name every award winner before your fourth miss.",
    },
    {
      name: 'Wrong Locker', kind: 'Daily', link: '/wrong-locker', daily: 'wrong-locker', icon: 'locker', trim: 'var(--mustard)', limitsMisses: true,
      blurb: 'Four players to a locker room, and one of them does not belong. Find him in five rooms before your third miss.',
    },
    {
      name: 'Draft Class', kind: 'Daily', link: '/draft-class', daily: 'draft-class', icon: 'board', trim: 'var(--teal)',
      blurb: 'Five players from one draft class. Put them back in the order they were picked, in three tries.',
    },
    {
      name: 'Born and Raised', kind: 'Daily', link: '/born-and-raised', daily: 'born-and-raised', icon: 'pin', trim: 'var(--teal)', scoresPoints: true,
      blurb: 'Five players, one map. Tap the state each one was born in.',
    },
    { name: "Numbers Don't Lie", kind: 'Daily quiz', link: '/numbers-dont-lie', icon: 'chart', trim: 'var(--navy)', play: "Play today's quiz", quiz: true,
      blurb: 'Five questions about records, nicknames, famous numbers and history. Choose your leagues in practice.' },
  ];

  // Undefined while checking availability; null after a failed request.
  private readonly today = signal<TodayEntry[] | null | undefined>(undefined);
  private readonly stats = signal<GameStats[]>([]);
  private readonly paused = signal<string[]>([]);
  /** Today's Eastern date, moved on by rollover() so a page left open overnight starts the new day whole. */
  private readonly day = signal(easternDate());
  private readonly quizState = computed(() => numbersToday(this.day()));
  private readonly quizStreak = computed(() => numbersStreak(this.day()));

  protected readonly cards = computed(() => {
    const today = this.today();
    const stats = this.stats();
    const paused = this.paused();
    const loaded = today === undefined ? null : today !== null;
    const find = <T extends { game: GameSlug; league?: League }>(rows: T[] | null | undefined, game: GameSlug | undefined, league: League) =>
      rows?.find((r) => r.game === game && (r.league ?? 'nba') === league);
    return this.games.map((card) => {
      const none = { leagues: [] as Edition[], anyEditionOpen: false };
      if (paused.includes(card.link.slice(1))) return { ...card, status: { label: 'Taking a break', open: false } as PuzzleStatus, ...none, streak: 0 };
      if (card.quiz) return { ...card, status: quizStatus(card.play!, this.quizState()), ...none, streak: this.quizStreak() };
      const status = cardStatus(card, find(today, card.daily, 'nba'), loaded);
      // Another league's edition shows only once the API lists it for today.
      const editions: Edition[] = OTHER_LEAGUES.flatMap((league) => {
        const entry = find(today, card.daily, league);
        return entry ? [{ league, name: LEAGUE_NAMES[league], link: `${card.link}/${league}`, status: cardStatus(card, entry, loaded) }] : [];
      });
      const all = [status, ...editions.map((e) => e.status)];
      return {
        ...card,
        // Foil once every edition is solved; gold only if each took one guess.
        status: editions.length
          ? { ...status, foil: all.every((s) => s.foil) ? (all.every((s) => s.foil === 'gold') ? 'gold' : 'holo') : undefined } as typeof status
          : status,
        // With no other league live the card keeps its single button; otherwise NBA leads a tile for each.
        leagues: editions.length ? [{ league: 'nba' as League, name: LEAGUE_NAMES.nba, link: card.link, status }, ...editions] : [],
        anyEditionOpen: editions.some((e) => e.status.open),
        streak: Math.max(...(['nba', ...OTHER_LEAGUES] as League[]).map((league) => find(stats, card.daily, league)?.currentStreak ?? 0)),
      };
    });
  });
  protected readonly leagueNames = LEAGUE_NAMES;
  /** The number of games in words, from the list itself, so a new game never leaves the welcome out of date. */
  private readonly allGames = COUNT_WORDS[this.games.length] ?? String(this.games.length);
  protected readonly plan = computed(() => {
    const today = this.today();
    return today ? todayPlan(today, this.quizState(), this.paused()) : null;
  });
  /** The longest run going in any daily, league or the quiz. */
  protected readonly bestStreak = computed(() => Math.max(this.quizStreak(), ...this.stats().map((s) => s.currentStreak ?? 0)));
  protected readonly dateLabel = computed(() => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' })
    .format(new Date(`${this.day()}T12:00:00-05:00`)));
  protected readonly midnight = signal(nextEasternMidnight());
  protected readonly todayFailed = computed(() => this.today() === null);
  private readonly api = inject(GameApi);
  protected readonly countWord = computed(() => this.today() === undefined ? this.allGames : COUNT_WORDS[this.cards().filter((c) => c.status.open).length] ?? this.allGames);

  constructor() {
    // If the API is down the cards still link to the games, which report the problem themselves.
    const api = this.api;
    this.loadToday();
    this.loadStats();
    // A game paused by its feature flag shows as taking a break; without this list every game stays open.
    api.paused().subscribe({ next: (paused) => this.paused.set(paused), error: () => {} });
  }

  /** At midnight Eastern: the date, the quiz, streaks and the day's puzzles all move on together. */
  protected rollover(): void {
    this.day.set(easternDate());
    this.midnight.set(nextEasternMidnight());
    this.loadToday();
    this.loadStats();
  }

  /** Streaks are a bonus; the cards work without them. */
  private loadStats(): void {
    this.api.stats().subscribe({ next: (stats) => this.stats.set(stats), error: () => {} });
  }

  protected loadToday(): void {
    this.today.set(undefined);
    this.api.today().subscribe({ next: (entries) => this.today.set(entries), error: () => this.today.set(null) });
  }
}
