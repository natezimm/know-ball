import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { GameApi, GameSlug, GameStats, LEAGUE_NAMES, League, OTHER_LEAGUES, TodayEntry } from '../../core/game-api';
import { easternDate, nextEasternMidnight } from '../../core/games';
import { numbersStreak, numbersToday } from '../../core/numbers-today';
import { PuzzleStatus, cardStatus, quizStatus, todayPlan } from '../../core/today-plan';
import { Countdown } from '../../shared/countdown/countdown';
import { CardObject } from './card-object';
import { Tilt } from '../../shared/tilt/tilt';

interface GameCard {
  name: string;
  blurb: string;
  /** What kind of game it is, in a word or two, above its name. */
  kind: string;
  /** The play label for a game without a tracked daily puzzle. */
  play?: string;
  /** The colour of this game's card border. One theme for the site, one trim per game. */
  trim: string;
  link: string;
  /** Set for the games whose daily state the home page tracks; the others open whenever you like. */
  daily?: GameSlug;
  /** A daily that counts misses rather than guesses (Team Photo), whose today entry reports misses. */
  limitsMisses?: boolean;
  /** A daily scored in points (Born and Raised, Both Benches), whose today entry reports points. */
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

const COUNT_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen'];

@Component({
  selector: 'app-home',
  imports: [NgTemplateOutlet, RouterLink, Tilt, Countdown, CardObject],
  template: `
    <section class="hero">
      <p class="kicker">Daily sports trivia</p>
      <h1>{{ countWord() }} ways to prove you <span class="script">know ball.</span></h1>
      <p class="lede">A new puzzle in every game at midnight Eastern, the same for everyone.</p>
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
        <li class="card" kbTilt [class]="'card g-' + card.link.slice(1)" [style.--trim]="card.trim" [class.off]="!card.status.open && !card.anyEditionOpen" [class.kb-foil]="card.status.foil">
          <i class="kb-shine" [class.gold]="card.status.foil === 'gold'" aria-hidden="true"></i>
          <!-- What turns this card into its game's object: a letterman patch, a clipboard clip, a locker door... -->
          <app-card-object [game]="card.link.slice(1)" />
          <div class="top">
            <span class="no">{{ card.kind }}</span>
            @if (card.streak) {
              <span class="streak" [attr.aria-label]="card.streak + '-day streak'"><span aria-hidden="true">🔥</span>{{ card.streak }}</span>
            }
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
    </ng-template>  `,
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
      --frame: inset 0 0 0 2px var(--cream), inset 0 0 0 4px var(--navy);
      box-shadow: var(--frame), var(--card-lift);
      transition: transform var(--dur-fast) ease, box-shadow var(--dur-fast) ease;
    }
    .card.off { opacity: .75; }
    /* The streak sits beside the kind, clear of each card's corner piece. */
    .top { display: flex; align-items: center; gap: 10px; }
    .no { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: .12em; color: var(--muted); }
    .streak { font-weight: 700; font-size: var(--fs-sm); }
    h2 { margin: 8px 0 0; font: 400 var(--fs-lg)/1.15 var(--display); }
    p { margin: 0; flex: 1; color: var(--muted); font-size: var(--fs-md); line-height: 1.3; }
    .badge {
      align-self: flex-start; margin-top: 10px; padding: 3px 12px; border: 2px solid var(--navy); border-radius: var(--radius-pill);
      font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: .06em;
      background: var(--surface); color: var(--navy);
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
      box-shadow: var(--frame), 6px 12px 0 rgb(29 43 83 / .14);
      transition: box-shadow var(--dur-fast) ease;
    }


    /* ---------- Each card is made of its game's object ----------
       Here the card's stock: felt, paper, a board, a frame. The pieces on it (patch, clip, vents...) are CardObject. */
    /* Letter Jacket: red felt, sleeve stripes and a chenille patch. */
    .grid > .card.g-letter-jacket { background: var(--red); color: var(--cream); border-color: var(--navy); --frame: inset 0 0 0 3px var(--cream), inset 0 0 0 5px var(--navy); padding-bottom: 42px; }
    .g-letter-jacket::before { content: ""; position: absolute; inset: auto 0 0; height: 26px; z-index: -1; border-radius: 0 0 var(--radius-sm) var(--radius-sm);
      background: linear-gradient(var(--red) 0 4px, var(--cream) 4px 9px, var(--navy) 9px 14px, var(--cream) 14px 19px, var(--red) 19px); }
    .g-letter-jacket .no, .g-letter-jacket p { color: var(--cream); opacity: .92; }
    .g-letter-jacket h2, .g-letter-jacket p { padding-right: 84px; }

    /* Scouting Report: a clipboard with ruled paper. */
    .grid > .card.g-scouting-report { border: 10px solid var(--board-wood); border-radius: var(--radius-xl); padding-top: 34px; padding-left: 42px; --frame: inset 0 0 0 2px var(--navy);
      background: repeating-linear-gradient(transparent 0 25px, rgb(31 111 107 / .22) 25px 26px) 0 58px / 100% 100% no-repeat, var(--surface); }
    .g-scouting-report::before { content: ""; position: absolute; top: 0; bottom: 0; left: 30px; width: 2px; background: rgb(185 45 34 / .45); z-index: -1; }
    .g-scouting-report .set-no { border-color: var(--board-wood); }
    .g-scouting-report h2 { padding-right: 64px; }

    /* Career Path: jersey side stripes and a big outlined number. */
    .grid > .card.g-career-path { padding-left: 36px; padding-right: 36px;
      background: linear-gradient(90deg, var(--mustard) 0 10px, var(--navy) 10px 16px, var(--mustard) 16px 22px, transparent 22px calc(100% - 22px), var(--mustard) calc(100% - 22px) calc(100% - 16px), var(--navy) calc(100% - 16px) calc(100% - 10px), var(--mustard) calc(100% - 10px)), var(--surface); }

    /* Back of the Card: grey card back, a name bar blacked out, faint stat rows. */
    .grid > .card.g-back-of-the-card { background: var(--surface-2); padding-top: 54px; }

    /* Team Photo: a framed, matted photo with a blank row of players; the caption is centred under it. */
    .grid > .card.g-team-photo { border: 12px solid var(--photo-frame); border-radius: var(--radius-sm); text-align: center; align-items: center; padding-top: 98px;
      --frame: inset 0 0 0 10px var(--surface), inset 0 0 0 12px var(--tan); }
    .g-team-photo .top { align-self: stretch; justify-content: center; }
    .g-team-photo .leagues, .g-team-photo .badge { align-self: stretch; }
    .g-team-photo .badge:not(.league) { align-self: center; }
    .g-team-photo h2 { margin-top: 4px; }
    .g-team-photo .set-no { border-color: var(--photo-frame); }

    /* Pass It On: a chain from one player to the other. */
    .grid > .card.g-pass-it-on { background: radial-gradient(circle at 100% 0, rgb(31 111 107 / .12) 0 90px, transparent 91px), var(--surface); }
    .g-pass-it-on h2 { padding-right: 100px; }

    /* Trophy Room: a glass case with a shelf of cups and a wooden base. */
    .grid > .card.g-trophy-room { background: linear-gradient(115deg, transparent 0 55%, var(--glass) 55% 62%, transparent 62%), var(--surface); padding-bottom: 34px; }
    .g-trophy-room h2, .g-trophy-room p { padding-right: 96px; }

    /* Wrong Locker: a mustard locker door with vents, a number plate and a latch. */
    .grid > .card.g-wrong-locker { background: linear-gradient(90deg, rgb(0 0 0 / .05) 0 50%, transparent 50%), var(--mustard); color: var(--mustard-ink); border-color: var(--navy); padding-right: 46px; }
    .g-wrong-locker .no, .g-wrong-locker p { color: var(--mustard-ink); opacity: .88; }
    .g-wrong-locker h2, .g-wrong-locker p { padding-right: 70px; }
    .g-wrong-locker .set-no { border-color: var(--navy); }

    /* Draft Class: the navy draft board, with the first pick card pinned up. */
    .grid > .card.g-draft-class { background: repeating-linear-gradient(transparent 0 34px, rgb(246 236 210 / .08) 34px 36px), var(--bar-bg); color: var(--bar-ink); }
    .g-draft-class .no { color: var(--mustard); }
    .g-draft-class p { color: var(--bar-ink); opacity: .85; }
    .g-draft-class h2 { padding-right: 70px; }
    .g-draft-class .badge { box-shadow: 2px 2px 0 rgb(0 0 0 / .4); }

    /* Born and Raised: map contours around a pin. */
    .grid > .card.g-born-and-raised { background: repeating-radial-gradient(circle at 85% 18%, transparent 0 14px, rgb(31 111 107 / .16) 14px 15.5px), var(--surface); }
    .g-born-and-raised h2, .g-born-and-raised p { padding-right: 60px; }

    /* Who Had More: a tale-of-the-tape split, with the two bars at the top right. */
    .grid > .card.g-who-had-more { background: linear-gradient(100deg, var(--surface) 0 72%, rgb(185 45 34 / .08) 72%), var(--surface); }
    .g-who-had-more h2, .g-who-had-more p { padding-right: 76px; }
    /* Home Field: mowing stripes behind the ballpark. */
    .grid > .card.g-home-field { background: repeating-linear-gradient(90deg, rgb(47 107 58 / .1) 0 18px, transparent 18px 36px), var(--surface); }
    .g-home-field h2, .g-home-field p { padding-right: 96px; }

    /* Both Benches: a grid on a bench. */
    .grid > .card.g-both-benches { padding-bottom: 30px; }
    .g-both-benches h2, .g-both-benches p { padding-right: 84px; }

    /* Numbers Don't Lie: a scoreboard with an LED ticker of famous numbers. */
    .grid > .card.g-numbers-dont-lie { background: var(--bar-bg); color: var(--bar-ink); border-color: var(--mustard); padding-top: 64px; }
    .g-numbers-dont-lie .no { color: var(--mustard); }
    .g-numbers-dont-lie p { color: var(--bar-ink); opacity: .85; }

    @media (max-width: 500px) {
      .g-letter-jacket h2, .g-letter-jacket p { padding-right: 64px; }
      .g-trophy-room p, .g-wrong-locker p, .g-born-and-raised p, .g-who-had-more p, .g-home-field p, .g-both-benches p { padding-right: 0; }
      .g-home-field h2 { padding-right: 76px; }
      .g-trophy-room h2 { padding-right: 80px; }
      .g-pass-it-on h2 { padding-right: 80px; }
      .grid > .card.g-career-path { padding-left: 30px; padding-right: 30px; }
      .grid > .card.g-scouting-report { padding-left: 36px; }
      .grid > .card.g-team-photo { padding-top: 92px; }
      .grid > .card.g-letter-jacket { padding-bottom: 40px; }
      .grid > .card.g-numbers-dont-lie { padding-top: 62px; }
      .grid > .card.g-back-of-the-card { padding-top: 52px; }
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
    { name: 'Letter Jacket', kind: 'Daily word', link: '/letter-jacket', daily: 'letter-jacket', trim: 'var(--red)', blurb: 'Six guesses to find the sports word of the day.' },
    {
      name: 'Scouting Report', kind: 'Daily', link: '/scouting-report', daily: 'scouting-report', trim: 'var(--teal)',
      blurb: 'Guess the player in 8 tries with team, position, height, age and number clues.',
    },
    {
      name: 'Career Path', kind: 'Daily', link: '/career-path', daily: 'career-path', trim: 'var(--mustard)',
      blurb: 'Every team they played for, in order. Who is it?',
    },
    {
      name: 'Back of the Card', kind: 'Daily', link: '/back-of-the-card', daily: 'back-of-the-card', trim: 'var(--gold)',
      blurb: "Every season's stats from a player's card, with the name blacked out. Who is it?",
    },
    {
      name: 'Team Photo', kind: 'Daily', link: '/team-photo', daily: 'team-photo', trim: 'var(--red)', limitsMisses: true,
      blurb: 'A blank team photo of a Finals, Super Bowl, World Series or Stanley Cup Final team. Name the starters before your fourth miss.',
    },
    {
      name: 'Pass It On', kind: 'Daily', link: '/pass-it-on', daily: 'pass-it-on', trim: 'var(--teal)', limitsMisses: true,
      blurb: 'Get from one player to another by naming teammates, one link at a time.',
    },
    {
      name: 'Trophy Room', kind: 'Daily', link: '/trophy-room', daily: 'trophy-room', trim: 'var(--gold)', limitsMisses: true,
      blurb: "One season's trophy shelf. Name every award winner before your fourth miss.",
    },
    {
      name: 'Wrong Locker', kind: 'Daily', link: '/wrong-locker', daily: 'wrong-locker', trim: 'var(--mustard)', limitsMisses: true,
      blurb: 'Four players to a locker room, and one of them does not belong. Find him in five rooms before your third miss.',
    },
    {
      name: 'Draft Class', kind: 'Daily', link: '/draft-class', daily: 'draft-class', trim: 'var(--teal)',
      blurb: 'Five players from one draft class. Put them back in the order they were picked, in three tries.',
    },
    {
      name: 'Born and Raised', kind: 'Daily', link: '/born-and-raised', daily: 'born-and-raised', trim: 'var(--teal)', scoresPoints: true,
      blurb: 'Five players, one map. Tap the state each one was born in.',
    },
    {
      name: 'Who Had More', kind: 'Daily', link: '/who-had-more', daily: 'who-had-more', trim: 'var(--red)', scoresPoints: true,
      blurb: 'Two players, one stat. Tap the one who had more, and keep it going for ten in a row.',
    },
    {
      name: 'Home Field', kind: 'Daily', link: '/home-field', daily: 'home-field', trim: 'var(--red)', scoresPoints: true,
      blurb: 'Five arenas, stadiums and ballparks. Drop a pin where each one stands.',
    },
    {
      name: 'Both Benches', kind: 'Daily', link: '/both-benches', daily: 'both-benches', trim: 'var(--red)', scoresPoints: true,
      blurb: 'Three teams across, three down. Fill each square with a player who played for both.',
    },
    { name: "Numbers Don't Lie", kind: 'Daily quiz', link: '/numbers-dont-lie', trim: 'var(--navy)', play: "Play today's quiz", quiz: true,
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
