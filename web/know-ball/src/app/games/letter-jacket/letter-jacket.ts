import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, afterRenderEffect, computed, effect, inject, input, signal, untracked, viewChild, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ArchiveEntry, GameApi, GameStats } from '../../core/game-api';
import { firstVisit } from '../../core/first-visit';
import { shareHeadline, shareText } from '../../core/share';
import { Countdown } from '../../shared/countdown/countdown';
import { NextGame } from '../../shared/next-game/next-game';
import { Tilt } from '../../shared/tilt/tilt';
import { LetterJacketKeyboard } from './keyboard';
import { HintType } from './letter-jacket-api';
import { Attempt, MAX_ATTEMPTS, LetterJacketGame, RoundMode } from './letter-jacket-game';
import { LetterStatus } from './scoring';
import { WORD_LENGTHS, WordLength, formatTime, getStats, resetStats } from './letter-jacket-stats';
import { LetterJacketGrid } from './word-grid';

const MESSAGE_MS = 3000;

/** Know Ball's own share marks: a filled dot for a letter in its spot, half for elsewhere, empty for a miss. */
export const SHARE_MARKS: Record<LetterStatus, string> = { correct: '●', present: '◐', absent: '○' };

/**
 * The text a finished game shares: a headline, one row of marks per guess, and the link. A daily names its number, as
 * the other dailies do; a practice round names its word length.
 */
export function shareResult(attempts: readonly Attempt[], won: boolean, wordLength: number, dailyNumber: number | null = null): string {
  const rows = attempts.map((a) => a.score.map((s) => SHARE_MARKS[s]).join(' '));
  const headline = dailyNumber === null
    ? `Know Ball · Letter Jacket ${won ? attempts.length : 'X'}/${MAX_ATTEMPTS} (${wordLength} letters)`
    : shareHeadline('Letter Jacket', dailyNumber, attempts.length, MAX_ATTEMPTS, won);
  return [headline, ...rows, 'https://knowball.nathanzimmerman.com/letter-jacket'].join('\n');
}

/**
 * Letter Jacket: guess the sports word in six tries. "/letter-jacket" is today's word, the same for everyone, with a
 * streak and an archive like the other dailies; "/letter-jacket/puzzle/:id" is a past one. "/letter-jacket/practice"
 * is a random word of 4, 5 or 6 letters as often as you like, with stats per word length kept in this browser.
 */
import { TodayRail } from '../../shared/today-rail/today-rail';
@Component({
  selector: 'app-letter-jacket',
  imports: [Countdown, DatePipe, NextGame, NgTemplateOutlet, LetterJacketGrid, LetterJacketKeyboard, RouterLink, Tilt, TodayRail],
  providers: [LetterJacketGame],
  host: { '(window:keydown)': 'onKeydown($event)' },
  template: `
    <div class="kb-with-rail">
    <section class="letter-jacket" aria-label="Letter Jacket game">
      <header class="top kb-game-top">
        <h1 class="kb-wordmark">Letter Jacket</h1>
        <div class="kb-icons">
          <button type="button" class="kb-icon" aria-label="How to play" title="How to play" (mousedown)="$event.preventDefault()" (click)="open(helpDialog)">?</button>
          <button type="button" class="kb-icon" aria-label="Stats" title="Stats" (mousedown)="$event.preventDefault()" (click)="openStats()">
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14V8h3v6zm4.5 0V2h3v12zM11 14V5h3v9z" /></svg>
          </button>
          <button type="button" class="kb-icon" aria-label="Past puzzles" title="Past puzzles and practice" (mousedown)="$event.preventDefault()" (click)="openArchive()">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 1h2v2h4V1h2v2h2v12H2V3h2zm8 6H4v6h8zM5.5 8.5h2v2h-2z" fill-rule="evenodd" />
            </svg>
          </button>
          @if (practice()) {
          <button
            type="button"
            class="kb-icon"
            aria-label="New game"
            title="New word"
            [disabled]="game.busy()"
            (mousedown)="$event.preventDefault()"
            (click)="requestNewGame()"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 2.5a5.5 5.5 0 1 0 5.4 6.5h-2.1A3.5 3.5 0 1 1 8 4.5c.9 0 1.8.4 2.4 1L8.5 7.4H14V1.9l-2.2 2.2A5.5 5.5 0 0 0 8 2.5z" />
            </svg>
          </button>
          }
        </div>
      </header>

      <div class="toolbar kb-meta">
        @if (!practice()) {
          <span class="kb-label daily-label">
            @if (game.daily(); as d) {
              <!-- Short enough to share a row with the guess count on a 320px phone; the tiles show the length. -->
              No. {{ d.number }} · {{ d.date | date: 'MMM d' }}
            } @else {
              Today's word
            }
          </span>
        } @else {
        <div class="lengths" role="group" aria-label="Word length">
          <span class="kb-label" aria-hidden="true">Letters</span>
          @for (n of lengths; track n) {
            <button
              type="button"
              class="kb-tap"
              [class.selected]="n === game.wordLength()"
              [attr.aria-pressed]="n === game.wordLength()"
              [attr.aria-label]="n + ' letters'"
              [disabled]="game.busy()"
              (mousedown)="$event.preventDefault()"
              (click)="changeLength(n)"
            >
              {{ n }}
            </button>
          }
        </div>
        }
        <span class="status" role="status">{{ statusText() }}</span>
      </div>

      @if (game.status() === 'expired') {
        <div class="expired" role="alert">
          @if (practice()) {
            <p>This round is no longer available. It may have expired or the server restarted. Your stats are unchanged.</p>
            <button type="button" class="kb-btn primary" (click)="game.start()">Start a fresh game</button>
          } @else {
            <p>There is no Letter Jacket puzzle here.</p>
            <a class="kb-btn primary" routerLink="/letter-jacket/practice">Practice round</a>
            @if (puzzleId()) { <a class="kb-btn" routerLink="/letter-jacket">Today's word</a> }
          }
        </div>
      }

      @if (game.status() === 'error') {
        @if (intro) { <p class="intro">{{ intro }}</p> }
        <div class="expired" role="alert">
          @if (game.gameId()) {
            <p>Your game could not be loaded. Your round is saved, so nothing is lost.</p>
          } @else {
            <p>A new game could not be started. Check your connection and try again.</p>
          }
          <button type="button" class="kb-btn primary" (click)="game.retry()">Try again</button>
        </div>
        <div class="kb-rules">
          <h2>How to play</h2>
          <ng-container [ngTemplateOutlet]="rules" />
        </div>
      }

      @if (game.result(); as result) {
        <div class="outcome kb-result" kbTilt [class.won]="result.won"
          [attr.data-tier]="result.won ? (result.guesses === 1 ? 'gold' : 'holo') : null" [attr.data-stamp]="result.won && result.guesses === 1 ? 'First try' : null">
          <i class="kb-shine" aria-hidden="true"></i>
          <span class="tile-mark" aria-hidden="true">{{ result.answer[0] }}</span>
          <div class="kb-result-who">
            <span class="kb-label">
              @if (result.won) {
                Solved in {{ result.guesses }} {{ result.guesses === 1 ? 'guess' : 'guesses' }} · {{ formatTime(result.timeMs) }}
              } @else {
                The word was
              }
            </span>
            <strong>{{ result.answer }}</strong>
            @if (game.categoryHint(); as category) {
              <span class="kb-result-detail">{{ category }}</span>
            }
          </div>
          <div class="kb-result-next">
            <button type="button" class="kb-btn primary" (mousedown)="$event.preventDefault()" (click)="share()">{{ shareLabel() }}</button>
            @if (practice()) {
              <button type="button" class="kb-btn" (mousedown)="$event.preventDefault()" (click)="requestNewGame()">Play again</button>
            } @else {
              <a class="kb-btn" routerLink="/letter-jacket/practice">Practice round</a>
            }
            @if (!game.daily()?.nextPuzzleAt) {
              <a class="kb-btn" routerLink="/letter-jacket">Today's word</a>
            }
            <app-next-game current="letter-jacket" />
            @if (game.daily()?.nextPuzzleAt; as next) {
              <span class="count kb-result-count">Next word in <app-countdown [until]="next" (done)="game.loadDaily()" /></span>
            }
          </div>
        </div>
      } @else {
        <div class="hints" role="group" aria-labelledby="letter-jacket-hints">
          <span id="letter-jacket-hints" class="kb-label">Hints</span>
          <button
            type="button"
            class="btn hint kb-tap"
            [class.revealed]="game.categoryHint()"
            [disabled]="game.status() !== 'playing'"
            (mousedown)="$event.preventDefault()"
            (click)="openHint('category')"
          >
            {{ game.categoryHint() || 'Category' }}
          </button>
          <button
            type="button"
            class="btn hint kb-tap"
            [class.revealed]="game.letterHint()"
            [disabled]="game.status() !== 'playing'"
            (mousedown)="$event.preventDefault()"
            (click)="openHint('letter')"
          >
            @if (game.letterHint(); as hint) {
              Letter {{ hint.position }} is {{ hint.letter.toUpperCase() }}
            } @else {
              Letter
            }
          </button>
          <button type="button" class="kb-link give-up" [disabled]="game.status() !== 'playing'" (mousedown)="$event.preventDefault()" (click)="open(giveUpDialog)">
            Show word
          </button>
        </div>
      }

      <app-letter-jacket-grid
        class="board"
        [style.--cols]="game.wordLength()"
        [attempts]="game.attempts()"
        [currentGuess]="game.currentGuess()"
        [wordLength]="game.wordLength()"
        [active]="game.status() === 'playing' || game.status() === 'validating' || game.status() === 'loading'"
        [hint]="game.letterHint()"
        [shake]="shaking()"
      />

      <app-letter-jacket-keyboard [statuses]="game.letterStatuses()" (pressed)="game.press($event)" />

      @if (!game.result() && game.message(); as message) {
        <p class="kb-toast" role="status">{{ message }}</p>
      }
    </section>
    <app-today-rail current="letter-jacket" />
    </div>

    <!-- Shown in the dialog, and on the page when there is no word to play. -->
    <ng-template #rules>
      <div class="help">
        <p>Find the sports word in six guesses. Every guess must be a real word of the same length.</p>
        <p>After each guess the tiles show how close you are:</p>
        <ul class="legend">
          <li><i class="ok"></i><span><b>Teal</b>: the letter is in the word, in that spot.</span></li>
          <li><i class="close"></i><span><b>Striped mustard</b>: the letter is in the word, somewhere else.</span></li>
          <li><i class="miss"></i><span><b>Tan</b>: the letter is not in the word.</span></li>
        </ul>
        <p>Stuck? The Category and Letter hints are free and never use up a guess. Show word ends the game as a loss.</p>
        <p class="fine">
          A new daily word at midnight Eastern, the same for everyone, with a streak and past puzzles to catch up on.
          Practice rounds, under Past puzzles, give a random word of 4, 5 or 6 letters as often as you like and keep their own stats in this browser.
        </p>
      </div>
    </ng-template>

    <dialog #helpDialog class="kb-dialog" aria-labelledby="letter-jacket-help-title" (click)="closeOnBackdrop($event)">
      <div class="kb-dialog-head">
        <h2 id="letter-jacket-help-title">How to play</h2>
        <button type="button" class="kb-close" aria-label="Close" (click)="helpDialog.close()">×</button>
      </div>
      <ng-container [ngTemplateOutlet]="rules" />
    </dialog>

    <dialog #confirmDialog class="kb-dialog" aria-labelledby="letter-jacket-confirm-title" (click)="closeOnBackdrop($event)" (close)="pendingLength.set(null)">
      <div class="kb-dialog-head">
        <h2 id="letter-jacket-confirm-title">Start a new word?</h2>
        <button type="button" class="kb-close" aria-label="Close" (click)="confirmDialog.close()">×</button>
      </div>
      <p>This game counts as a loss in your stats if you leave it now.</p>
      <div class="choices">
        <button type="button" class="kb-btn primary" (click)="confirmNewGame()">Start new word</button>
        <button type="button" class="kb-btn" autofocus (click)="confirmDialog.close()">Keep playing</button>
      </div>
    </dialog>

    <dialog #giveUpDialog class="kb-dialog" aria-labelledby="letter-jacket-give-up-title" (click)="closeOnBackdrop($event)">
      <div class="kb-dialog-head">
        <h2 id="letter-jacket-give-up-title">Show the word?</h2>
        <button type="button" class="kb-close" aria-label="Close" (click)="shut(giveUpDialog)">×</button>
      </div>
      <p>
        @if (practice()) {
          This ends the game as a loss in your stats.
        } @else {
          This ends the round as a loss: it counts as played, not won, and ends your streak.
        }
      </p>
      <div class="choices">
        <button type="button" class="kb-btn primary" (click)="shut(giveUpDialog); game.giveUp()">Show the word</button>
        <button type="button" class="kb-btn" autofocus (click)="shut(giveUpDialog)">Keep playing</button>
      </div>
    </dialog>

    <dialog #hintDialog class="kb-dialog" aria-labelledby="letter-jacket-hint-title" (click)="closeOnBackdrop($event)">
      <div class="kb-dialog-head">
        <h2 id="letter-jacket-hint-title">{{ hintType() === 'category' ? 'Category clue' : 'Letter hint' }}</h2>
        <button type="button" class="kb-close" aria-label="Close hint" (click)="hintDialog.close()">×</button>
      </div>
      <p class="muted">
        {{
          hintType() === 'category'
            ? 'The part of the sports world this word belongs to.'
            : 'One letter in its place, once per game.'
        }}
        Hints never use up a guess.
      </p>
      <div role="status">
        @if (hintType() === 'category' && game.categoryHint(); as category) {
          <p class="hint-result">{{ category }}</p>
        } @else if (hintType() === 'letter' && game.letterHint(); as hint) {
          <p class="hint-result">Letter {{ hint.position }} is {{ hint.letter.toUpperCase() }}</p>
        }
        @if (game.hintError(); as error) {
          <p class="error">{{ error }}</p>
        }
      </div>
      <!--
        One button throughout, and never disabled: a focused button that is disabled or removed
        swallows the next key press, so Enter and Escape would stop working in the dialog.
      -->
      <button
        type="button"
        class="kb-btn primary"
        autofocus
        [attr.aria-busy]="game.hintLoading()"
        (click)="hintShown() ? hintDialog.close() : game.revealHint(hintType())"
      >
        {{ hintButtonLabel() }}
      </button>
    </dialog>

    <dialog #statsDialog class="kb-dialog" aria-labelledby="letter-jacket-stats-title" (click)="closeOnBackdrop($event)" (close)="resetting.set(false)">
      <div class="kb-dialog-head">
        <h2 id="letter-jacket-stats-title">Statistics <small>{{ practice() ? game.wordLength() + '-letter practice words' : 'Daily words' }}</small></h2>
        <button type="button" class="kb-close" aria-label="Close statistics" (click)="statsDialog.close()">×</button>
      </div>
      @if (!practice()) {
        @if (dailyStats(); as st) {
          <dl class="stats four">
            <div><dd>{{ st.played }}</dd><dt>Played</dt></div>
            <div><dd>{{ st.played ? round(st.wins / st.played * 100) : 0 }}%</dd><dt>Win %</dt></div>
            <div><dd>{{ st.currentStreak }}</dd><dt>Streak</dt></div>
            <div><dd>{{ st.bestStreak }}</dd><dt>Best</dt></div>
          </dl>
          <h3 class="kb-label">Guesses to solve</h3>
          <ol class="bars">
            @for (count of st.distribution; track $index) {
              <li>
                <span>{{ $index + 1 }}</span>
                <i [style.width.%]="dailyBar(st, count)" [class.zero]="count === 0" [class.latest]="game.result()?.won && game.result()?.guesses === $index + 1">{{ count }}</i>
              </li>
            }
          </ol>
          <p class="fine">Daily words only. A past word counts toward your wins, but only words played on their own day keep a streak going.</p>
          <a class="kb-btn" routerLink="/stats" (click)="statsDialog.close()">All your stats</a>
        } @else {
          <p role="status">{{ dialogError() || 'Loading…' }}</p>
        }
      } @else {
      <dl class="stats">
        <div><dd>{{ stats().totalGames }}</dd><dt>Played</dt></div>
        <div><dd>{{ winRate() }}%</dd><dt>Win %</dt></div>
        <div><dd>{{ stats().currentStreak }}</dd><dt>Streak</dt></div>
        <div><dd>{{ stats().longestStreak }}</dd><dt>Best streak</dt></div>
        <div><dd>{{ formatTime(stats().fastestSolveMs) }}</dd><dt>Fastest</dt></div>
        <div><dd>{{ stats().fewestGuesses ?? '--' }}</dd><dt>Fewest guesses</dt></div>
      </dl>
      <h3 class="kb-label">Guesses to solve</h3>
      <ol class="bars">
        @for (count of stats().distribution; track $index) {
          <li>
            <span>{{ $index + 1 }}</span>
            <i [style.width.%]="barWidth(count)" [class.zero]="count === 0" [class.latest]="game.result()?.won && game.result()?.guesses === $index + 1">{{ count }}</i>
          </li>
        }
      </ol>
      @if (resetting()) {
        <div class="resets" role="group" aria-label="Reset stats">
          <p>Reset clears these numbers for good.</p>
          <button type="button" class="kb-btn primary" (click)="reset(game.wordLength())">Reset {{ game.wordLength() }}-letter stats</button>
          <button type="button" class="kb-btn" (click)="reset('all')">Reset all word lengths</button>
          <button type="button" class="kb-link" (click)="resetting.set(false)">Cancel</button>
        </div>
      } @else {
        <button type="button" class="kb-link" (click)="resetting.set(true)">Reset stats…</button>
      }
      }
    </dialog>

    <dialog #archiveDialog class="kb-dialog" aria-labelledby="letter-jacket-archive-title" (click)="closeOnBackdrop($event)">
      <div class="kb-dialog-head">
        <h2 id="letter-jacket-archive-title">Past puzzles</h2>
        <button type="button" class="kb-close" aria-label="Close" (click)="shut(archiveDialog)">×</button>
      </div>
      <div class="practice">
        @if (practice()) {
          <a class="kb-btn" routerLink="/letter-jacket" (click)="shut(archiveDialog)">Today's word</a>
          <span>Back to the daily word. Your practice round stays where you left it.</span>
        } @else {
          <a class="kb-btn" routerLink="/letter-jacket/practice" (click)="shut(archiveDialog)">Practice round</a>
          <span>A random word of 4, 5 or 6 letters that never counts toward your daily stats.</span>
        }
      </div>
      @if (archive(); as entries) {
        <ol class="archive">
          @for (entry of entries; track entry.puzzleId) {
            <li>
              <a [routerLink]="['/letter-jacket', 'puzzle', entry.puzzleId]" (click)="shut(archiveDialog)">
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
    :host { display: block; margin: 0 0 -44px; }
    /*
      --key is the height of a keyboard key and --chrome everything else that is not a tile: the site
      header, this game's rows above the board, the gaps, and the keyboard's own gaps. The board
      takes what is left of the screen's height, so the keyboard ends inside it.
    */
    .letter-jacket {
      max-width: 480px; margin: 0 auto; display: grid; gap: 12px; --trim: var(--red);
      --key: clamp(42px, 6.4dvh, 52px); --chrome: 328px; --tile-gap: 6px;
    }

    .hints { display: flex; align-items: center; gap: 8px; min-height: 34px; }
    .hints .give-up { margin-left: auto; color: var(--muted); white-space: nowrap; }
    .hints .give-up:hover:not(:disabled) { color: var(--bad); }
    .toolbar { flex-wrap: wrap; }
    .lengths { display: flex; align-items: center; gap: 12px; }
    .lengths .kb-label { margin-right: -2px; }
    .lengths button {
      width: 32px; height: 32px; padding: 0; border: 2px solid var(--line); border-radius: 50%;
      background: var(--surface); color: var(--text); font: 700 var(--fs-sm)/1 var(--font); cursor: pointer;
    }
    .lengths button.selected { background: var(--navy); color: var(--cream); }
    .lengths button:disabled { cursor: default; }
    .lengths button:disabled:not(.selected) { opacity: .5; }
    .status { font-size: var(--fs-md); font-style: italic; font-variant-numeric: tabular-nums; white-space: nowrap; }

    /* Hints look like ticket stubs: dashed until torn off, filled once revealed. */
    .btn.hint {
      border: 2px dashed var(--line); border-radius: var(--radius-sm); background: none; color: var(--text); padding: 3px 11px;
      font: 700 var(--fs-sm)/1.2 var(--font); cursor: pointer; white-space: nowrap;
    }
    .btn.hint:hover:not(:disabled) { background: var(--surface-2); }
    .btn.hint:disabled { opacity: .5; cursor: default; }
    .btn.hint.revealed { border-style: solid; background: var(--mustard); color: var(--mustard-ink); }
    .hint.revealed:disabled { opacity: 1; }

    /* The result: the answer's first letter as a tile, then the word in the card face. */
    .tile-mark {
      width: 58px; height: 58px; display: grid; place-items: center; border: 2px solid var(--navy); border-radius: var(--radius-sm);
      background: var(--miss); color: var(--miss-ink); font: 400 var(--fs-3xl)/1 var(--display); text-transform: uppercase;
    }
    .outcome.won .tile-mark { background: var(--ok); color: var(--ok-ink); }
    .outcome strong { letter-spacing: .08em; text-transform: uppercase; }
    .intro { margin: var(--space-4) 0 0; font-size: var(--fs-md); }
    .expired { padding: 12px; border: 2px solid var(--accent); border-radius: var(--radius); background: var(--surface); }
    .expired p { margin: 0 0 10px; }

    /* Tiles shrink to fit the narrower of the screen's width and its spare height. */
    .board {
      --tile: clamp(
        28px,
        min((100vw - 40px - (var(--cols) - 1) * var(--tile-gap)) / var(--cols), (100dvh - var(--chrome) - 3 * var(--key)) / 6),
        58px
      );
      padding: 4px 0;
    }
    /* Short screens, such as a small phone with the browser's bars showing: tighten every row. */
    @media (max-height: 720px) {
      :host { margin-top: -22px; }
      .letter-jacket { gap: 8px; --key: clamp(40px, 6.4dvh, 52px); --chrome: 270px; --tile-gap: 4px; }
      .toolbar { padding-bottom: 4px; }
      .board { padding: 2px 0; }
    }
    @media (max-height: 720px) and (max-width: 480px) {
      .letter-jacket { --chrome: 250px; }
    }

    .kb-dialog h2 small { display: block; margin-top: 4px; font: 500 var(--fs-sm)/1.3 var(--font); letter-spacing: 0; color: var(--muted); }
    .muted, .fine { color: var(--muted); }
    .fine { font-size: var(--fs-sm); }
    .hint-result { font: 400 var(--fs-xl)/1.2 var(--display); color: var(--accent); }
    .error { color: var(--bad); font-weight: 700; }
    .choices, .resets { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .resets p { flex-basis: 100%; margin: 4px 0; color: var(--muted); }

    .help { display: grid; gap: 4px; }
    .legend { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .legend li { display: flex; gap: 10px; align-items: baseline; }
    .legend i { flex: none; width: 16px; height: 16px; border: 2px solid var(--navy); border-radius: var(--radius-sm); translate: 0 2px; }
    .legend .ok { background: var(--ok); }
    .legend .close { background: var(--close) var(--clue-stripes); }
    .legend .miss { background: var(--miss); }

    .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 16px 0; }
    .stats.four { grid-template-columns: repeat(4, 1fr); gap: 8px; }
    .daily-label { white-space: nowrap; }
    .practice { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; padding: 10px 12px; border: 2px dashed var(--navy); border-radius: var(--radius-sm); }
    .practice span { color: var(--muted); font-size: var(--fs-sm); line-height: 1.3; }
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
      .practice { flex-direction: column; align-items: flex-start; gap: 8px; }
    }
    .stats div { padding: 12px 6px; border: 2px solid var(--navy); border-radius: var(--radius-sm); background: var(--cream); text-align: center; }
    .stats dd { margin: 0; font: 400 var(--fs-2xl)/1.1 var(--display); }
    .stats dt { margin-top: 3px; font-size: var(--fs-xs); font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--muted); }
    .bars { list-style: none; margin: 8px 0 14px; padding: 0; display: grid; gap: 4px; }
    .bars li { display: grid; grid-template-columns: 14px 1fr; align-items: center; gap: 8px; font-weight: 700; }
    .bars i {
      min-width: 26px; padding: 1px 7px; border-radius: var(--radius-sm); background: var(--navy); color: var(--cream);
      font-style: normal; font-size: var(--fs-sm); text-align: right; box-sizing: border-box;
    }
    .bars .latest { background: var(--ok); }
    .bars .zero { background: var(--miss); color: var(--miss-ink); }

    @media (max-width: 420px) {
      .tile-mark { width: 48px; height: 48px; font-size: var(--fs-2xl); }
    }
    /* On the narrowest phones the word lengths and the guess count must still share one row. */
    @media (max-width: 360px) {
      /* The hint row ran 9px past a 320px screen: its label is still read out, just not shown. */
      .hints { gap: 6px; }
      .hints > .kb-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
      .lengths { gap: 6px; }
      .stats.four { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; }
      .stats.four div { padding-inline: 0; }
      .stats.four dd { font-size: var(--fs-md); }
      .stats.four dt { letter-spacing: 0; }
      .status { font-size: var(--fs-sm); }
    }
  `,
})
export class LetterJacket {
  /** What the game is, for a page whose word could not be loaded; crawlers, kept off /api/, always see that page. */
  protected readonly intro: string | undefined = inject(ActivatedRoute).snapshot.data['description'];
  /** A past daily's puzzle id, from "/letter-jacket/puzzle/:puzzleId". */
  readonly puzzleId = input<string>();
  /** "practice" on "/letter-jacket/practice", from the route's data; today's word otherwise. */
  readonly mode = input<RoundMode>();

  protected readonly game = inject(LetterJacketGame);
  private readonly api = inject(GameApi);
  protected readonly practice = computed(() => this.mode() === 'practice');
  protected readonly dailyStats = signal<GameStats | null>(null);
  protected readonly archive = signal<ArchiveEntry[] | null>(null);
  protected readonly dialogError = signal('');
  protected readonly round = Math.round;
  protected readonly lengths = WORD_LENGTHS;
  protected readonly formatTime = formatTime;

  protected readonly hintType = signal<HintType>('category');
  /** The word length a confirmed new game will use, while the confirm dialog is open. */
  protected readonly pendingLength = signal<WordLength | null>(null);
  protected readonly resetting = signal(false);
  protected readonly shaking = signal(false);
  protected readonly shareLabel = signal('Share');
  protected readonly stats = signal(getStats(this.game.wordLength()));
  protected readonly winRate = computed(() => {
    const { wins, totalGames } = this.stats();
    return totalGames ? Math.round((wins / totalGames) * 100) : 0;
  });
  protected readonly hintShown = computed(() =>
    this.hintType() === 'category' ? !!this.game.categoryHint() : !!this.game.letterHint(),
  );
  protected readonly hintButtonLabel = computed(() => {
    if (this.hintShown()) return 'Got it';
    if (this.game.hintLoading()) return 'Loading…';
    return this.hintType() === 'category' ? 'Reveal category' : 'Reveal letter';
  });
  protected readonly statusText = computed(() => {
    switch (this.game.status()) {
      case 'loading':
        return 'Starting…';
      case 'error':
        return 'Unavailable';
      case 'expired':
        return 'Round unavailable';
      case 'validating':
        return 'Checking…';
      case 'revealing':
        return 'Revealing…';
      case 'complete':
        return this.game.result()?.won ? 'Solved' : 'Finished';
      default:
        return `Guess ${Math.min(this.game.attempts().length + 1, MAX_ATTEMPTS)} of ${MAX_ATTEMPTS}`;
    }
  });

  private readonly helpDialog = viewChild.required<ElementRef<HTMLDialogElement>>('helpDialog');
  private readonly hintDialog = viewChild.required<ElementRef<HTMLDialogElement>>('hintDialog');
  private readonly statsDialog = viewChild.required<ElementRef<HTMLDialogElement>>('statsDialog');
  private readonly confirmDialog = viewChild.required<ElementRef<HTMLDialogElement>>('confirmDialog');
  private readonly archiveDialog = viewChild.required<ElementRef<HTMLDialogElement>>('archiveDialog');

  constructor() {
    // The address decides the round: today's word, a past one, or practice.
    effect(() => {
      const mode = this.mode();
      const raw = this.puzzleId();
      const id = raw === undefined ? NaN : Number(raw);
      untracked(() => {
        if (mode === 'practice') this.game.resume();
        else this.game.loadDaily(Number.isInteger(id) ? id : undefined);
      });
    });

    effect(() => {
      if (this.game.status() !== 'expired') return;
      const dialog = this.hintDialog().nativeElement;
      if (dialog.open && typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    });

    // A newcomer gets How to play once, on a board with nothing on it yet.
    afterRenderEffect(() => {
      if (this.game.status() !== 'playing' || this.game.attempts().length || this.game.mode() !== 'daily' || this.puzzleId()) return;
      if (firstVisit('letter-jacket')) openDialog(this.helpDialog().nativeElement);
    });

    // A turned-away word shakes the row once.
    effect((onCleanup) => {
      if (!this.game.rejected()) return;
      this.shaking.set(true);
      const timer = setTimeout(() => this.shaking.set(false), 420);
      onCleanup(() => { clearTimeout(timer); this.shaking.set(false); });
    });

    effect((onCleanup) => {
      if (!this.game.message()) return;
      const timer = setTimeout(() => this.game.message.set(''), MESSAGE_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  /** A new word right away, or after asking when it would throw away a game with guesses on the board. */
  protected requestNewGame(length: WordLength = this.game.wordLength()): void {
    if (this.game.busy()) return;
    if (!this.game.inProgress()) {
      this.game.newGame(length);
      return;
    }
    this.pendingLength.set(length);
    openDialog(this.confirmDialog().nativeElement);
  }

  protected confirmNewGame(): void {
    const length = this.pendingLength() ?? this.game.wordLength();
    this.confirmDialog().nativeElement.close();
    this.game.newGame(length);
  }

  protected open(dialog: HTMLDialogElement): void {
    openDialog(dialog);
  }

  protected shut(dialog: HTMLDialogElement): void {
    // Test DOMs may lack close, as they may lack showModal.
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  protected async share(): Promise<void> {
    const result = this.game.result();
    if (!result) return;
    const daily = this.practice() ? null : this.game.daily();
    const outcome = await shareText(shareResult(this.game.attempts(), result.won, this.game.wordLength(), daily?.number ?? null));
    this.shareLabel.set(outcome === 'copied' ? 'Copied' : outcome === 'failed' ? 'Could not copy' : 'Share');
    if (outcome !== 'shared') setTimeout(() => this.shareLabel.set('Share'), 2500);
  }

  protected barWidth(count: number): number {
    const most = Math.max(...this.stats().distribution, 1);
    return Math.round((count / most) * 100);
  }

  protected changeLength(length: WordLength): void {
    if (length !== this.game.wordLength()) this.requestNewGame(length);
  }

  protected openHint(type: HintType): void {
    this.hintType.set(type);
    this.game.hintError.set('');
    openDialog(this.hintDialog().nativeElement);
  }

  protected openStats(): void {
    this.stats.set(getStats(this.game.wordLength()));
    openDialog(this.statsDialog().nativeElement);
    if (this.practice()) return;
    this.dailyStats.set(null);
    this.dialogError.set('');
    this.api.stats().subscribe({
      next: (all) => this.dailyStats.set(all.find((s) => s.game === 'letter-jacket') ?? null),
      error: () => this.dialogError.set('Your statistics could not be loaded.'),
    });
  }

  protected openArchive(): void {
    this.archive.set(null);
    this.dialogError.set('');
    openDialog(this.archiveDialog().nativeElement);
    this.api.archive('letter-jacket').subscribe({
      next: (entries) => this.archive.set(entries),
      error: () => this.dialogError.set('The archive could not be loaded.'),
    });
  }

  protected archiveLabel(entry: ArchiveEntry): string {
    switch (entry.status) {
      case 'won':
        return `Solved in ${entry.guesses}`;
      case 'lost':
        return 'Missed';
      case 'playing':
        return `${entry.guesses} guessed`;
      default:
        return 'Not played';
    }
  }

  protected dailyBar(stats: GameStats, count: number): number {
    const most = Math.max(...stats.distribution, 1);
    return Math.round((count / most) * 100);
  }

  protected reset(scope: WordLength | 'all'): void {
    resetStats(scope);
    this.resetting.set(false);
    this.stats.set(getStats(this.game.wordLength()));
  }

  /** A click on the dialog element itself, rather than its content, landed on the backdrop. */
  protected closeOnBackdrop(event: MouseEvent): void {
    const dialog = event.currentTarget as HTMLDialogElement;
    if (event.target === dialog) dialog.close();
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (document.querySelector('dialog[open]')) return;

    // Enter or Space on a focused control belongs to that control, with one exception:
    // once a full word is typed, Enter submits it even if a button still has focus.
    const onControl = event.target instanceof Element && !!event.target.closest('button, a, input, select, textarea');
    if (onControl && (event.key === 'Enter' || event.key === ' ')) {
      const wordReady =
        event.key === 'Enter' &&
        this.game.status() === 'playing' &&
        this.game.currentGuess().length === this.game.wordLength();
      if (!wordReady) return;
      event.preventDefault();
    }

    this.game.press(event.key);
  }
}

function openDialog(dialog: HTMLDialogElement): void {
  if (dialog.open) return;
  // Older browsers and test DOMs may lack showModal.
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}
