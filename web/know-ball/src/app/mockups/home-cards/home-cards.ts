import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';

type Slug =
  | 'letter-jacket' | 'scouting-report' | 'career-path' | 'back-of-the-card' | 'team-photo' | 'pass-it-on'
  | 'trophy-room' | 'wrong-locker' | 'draft-class' | 'born-and-raised' | 'numbers-dont-lie';

interface Tile { name: 'NBA' | 'NFL' | 'MLB' | 'NHL'; status: string; state?: 'done' | 'playing' | 'missed' }
interface MockCard { slug: Slug; name: string; kind: string; trim: string; blurb: string; pill?: string; tiles?: Tile[] }

const FOUR: Tile[] = [
  { name: 'NBA', status: 'Play No. 54' }, { name: 'NFL', status: 'Play No. 31' },
  { name: 'MLB', status: 'Play No. 11' }, { name: 'NHL', status: 'Play No. 10' },
];

/** The home page's eleven games with sample states, so every direction is judged on the same content. */
const CARDS: MockCard[] = [
  { slug: 'letter-jacket', name: 'Letter Jacket', kind: 'Word game', trim: 'var(--red)', pill: 'Play anytime',
    blurb: 'Six guesses to find a sports word of 4, 5 or 6 letters.' },
  { slug: 'scouting-report', name: 'Scouting Report', kind: 'Daily', trim: 'var(--teal)',
    blurb: 'Guess the player in 8 tries with team, position, height, age and number clues.',
    tiles: [{ name: 'NBA', status: 'Solved in 4', state: 'done' }, { name: 'NFL', status: 'Playing · 2 of 8', state: 'playing' }, FOUR[2], FOUR[3]] },
  { slug: 'career-path', name: 'Career Path', kind: 'Daily', trim: 'var(--mustard)', blurb: 'Every team they played for, in order. Who is it?', tiles: FOUR },
  { slug: 'back-of-the-card', name: 'Back of the Card', kind: 'Daily', trim: 'var(--gold)',
    blurb: "Every season's stats from a player's card, with the name blacked out. Who is it?", tiles: FOUR },
  { slug: 'team-photo', name: 'Team Photo', kind: 'Daily', trim: 'var(--red)',
    blurb: 'A blank team photo of a title team. Name the starters before your fourth miss.', tiles: FOUR },
  { slug: 'pass-it-on', name: 'Pass It On', kind: 'Daily', trim: 'var(--teal)',
    blurb: 'Get from one player to another by naming teammates, one link at a time.',
    tiles: [FOUR[0], { name: 'NFL', status: 'Missed', state: 'missed' }, FOUR[2], FOUR[3]] },
  { slug: 'trophy-room', name: 'Trophy Room', kind: 'Daily', trim: 'var(--gold)',
    blurb: "One season's trophy shelf. Name every award winner before your fourth miss.", tiles: FOUR },
  { slug: 'wrong-locker', name: 'Wrong Locker', kind: 'Daily', trim: 'var(--mustard)',
    blurb: 'Four players to a locker room, and one does not belong. Find him in five rooms.', tiles: FOUR.slice(0, 2) },
  { slug: 'draft-class', name: 'Draft Class', kind: 'Daily', trim: 'var(--teal)',
    blurb: 'Five players from one draft. Put them back in the order they were picked, in three tries.', tiles: FOUR },
  { slug: 'born-and-raised', name: 'Born and Raised', kind: 'Daily', trim: 'var(--teal)',
    blurb: 'Five players, one map. Tap the state each one was born in.', tiles: FOUR.slice(0, 3) },
  { slug: 'numbers-dont-lie', name: "Numbers Don't Lie", kind: 'Daily quiz', trim: 'var(--navy)', pill: "Play today's quiz",
    blurb: 'Five questions about records, nicknames, famous numbers and history.' },
];

type Direction = 'a' | 'b' | 'c';
const DIRECTIONS: { id: Direction; name: string; line: string }[] = [
  { id: 'a', name: 'A · Art window', line: 'Same card frame, but every card gets a picture window of its own game in play, the way a trading card has a photo.' },
  { id: 'b', name: 'B · The object itself', line: 'Each card is made of its game: a letterman patch, a clipboard, a locker door, a draft board, a scoreboard.' },
  { id: 'c', name: 'C · Pattern stock', line: 'The lightest change: one template, with a card stock pattern and an oversized emblem per game.' },
];

/**
 * Design lab for the home page cards: three directions for giving each game a card of its own, shown on the real
 * grid with the real palette (both themes) and sample states. Static, unlinked and noindex like the rest of /mockups.
 */
@Component({
  selector: 'app-home-cards-mock',
  imports: [RouterLink, NgTemplateOutlet],
  template: `
    <section class="intro">
      <p class="kb-label">Design mockup · not live</p>
      <h1>Home page cards, three ways</h1>
      <nav class="dirs" aria-label="Directions">
        @for (d of directions; track d.id) {
          <a [routerLink]="[]" [queryParams]="{ d: d.id }" [class.on]="dir() === d.id">{{ d.name }}</a>
        }
      </nav>
      <p class="line">{{ current().line }}</p>
    </section>

    <ul class="grid" [class]="'grid ' + dir()" aria-label="Games">
      @for (card of cards; track card.slug; let i = $index) {
        <li class="card" [class]="'card g-' + card.slug" [style.--trim]="card.trim">
          @switch (dir()) {
            @case ('a') {
              <div class="art" aria-hidden="true">
                <ng-container [ngTemplateOutlet]="art" [ngTemplateOutletContext]="{ $implicit: card.slug }" />
                <span class="kind-tag">{{ card.kind }}</span>
              </div>
              <h2>{{ card.name }}</h2>
              <p>{{ card.blurb }}</p>
            }
            @case ('b') {
              <span class="deco" aria-hidden="true">
                <ng-container [ngTemplateOutlet]="deco" [ngTemplateOutletContext]="{ $implicit: card.slug }" />
              </span>
              <span class="no">{{ card.kind }}</span>
              <h2>{{ card.name }}</h2>
              <p>{{ card.blurb }}</p>
            }
            @default {
              <span class="emblem" aria-hidden="true">
                <ng-container [ngTemplateOutlet]="glyph" [ngTemplateOutletContext]="{ $implicit: card.slug }" />
              </span>
              <span class="ribbon">{{ card.kind }}</span>
              <h2>{{ card.name }}</h2>
              <p>{{ card.blurb }}</p>
            }
          }
          @if (card.tiles) {
            <div class="leagues" [class.odd]="card.tiles.length % 2">
              @for (t of card.tiles; track t.name) {
                <span class="badge league" [class.done]="t.state === 'done' || t.state === 'missed'" [class.missed]="t.state === 'missed'" [class.playing]="t.state === 'playing'">
                  <span class="lg"><i class="ball" [class]="'ball ' + t.name"></i>{{ t.name }}</span>
                  <span class="st">{{ t.status }}</span>
                </span>
              }
            </div>
          } @else {
            <span class="badge pill">{{ card.pill }}</span>
          }
          <span class="set-no" aria-hidden="true">No. {{ i + 1 }}</span>
        </li>
      }
    </ul>

    <!-- Direction A: a little scene of each game mid-play, drawn on a 240 by 96 window. -->
    <ng-template #art let-slug>
      <svg viewBox="0 0 240 96" preserveAspectRatio="xMidYMid meet" class="scene">
        @switch (slug) {
          @case ('letter-jacket') {
            @for (l of ['B','L','O','C','K']; track $index; let j = $index) {
              <rect [attr.x]="23 + j * 40" y="8" width="34" height="36" rx="3" [attr.class]="'t ' + ['miss','close','miss','ok','miss'][j]" />
              <text [attr.x]="40 + j * 40" y="33" class="tl" [class.inv]="j === 3">{{ l }}</text>
            }
            @for (j of [0,1,2,3,4]; track j) {
              <rect [attr.x]="23 + j * 40" y="52" width="34" height="36" rx="3" class="t empty" [class.cur]="j === 0" />
            }
            <text x="40" y="77" class="tl">S</text>
          }
          @case ('scouting-report') {
            @for (h of ['TEAM','POS','HT','AGE','NO.']; track h; let j = $index) {
              <text [attr.x]="34 + j * 43" y="14" class="cap">{{ h }}</text>
              <rect [attr.x]="14 + j * 43" y="20" width="40" height="30" rx="3" [attr.class]="'t ' + ['miss','ok','close','close','miss'][j]" />
              <text [attr.x]="34 + j * 43" y="40" class="tv" [class.inv]="j === 1">{{ ['BOS','G','6-5','27 ↑','8 ↓'][j] }}</text>
              <rect [attr.x]="14 + j * 43" y="56" width="40" height="30" rx="3" [attr.class]="'t ' + ['ok','ok','ok','close','close'][j]" />
              <text [attr.x]="34 + j * 43" y="76" class="tv" [class.inv]="j < 3">{{ ['MIA','G','6-6','29 ↑','3 ↑'][j] }}</text>
            }
          }
          @case ('career-path') {
            <path d="M28 48H212" class="route" />
            @for (s of ['SEA','OKC','HOU','?']; track $index; let j = $index) {
              <circle [attr.cx]="28 + j * 61" cy="48" r="20" [attr.class]="j === 3 ? 'stop q' : 'stop s' + j" />
              <text [attr.x]="28 + j * 61" y="53" class="tv" [class.inv]="j < 3">{{ s }}</text>
              <text [attr.x]="28 + j * 61" y="86" class="cap">{{ ["'08", "'09", "'12", "'19"][j] }}</text>
            }
            <path d="M54 43l5 5-5 5M115 43l5 5-5 5M176 43l5 5-5 5" class="chev" />
          }
          @case ('back-of-the-card') {
            <rect x="14" y="10" width="212" height="18" rx="2" class="band" />
            <text x="22" y="23" class="cap l ink-band">NAME</text>
            <rect x="58" y="14" width="110" height="10" class="redact" />
            @for (h of ['YR','TM','G','PTS','REB','AST']; track h; let j = $index) {
              <text [attr.x]="30 + j * 36" y="44" class="cap">{{ h }}</text>
            }
            @for (r of [['11','CHA','66','9.6','4.2','2.1'],['12','CHA','78','14.8','5.1','3.0'],['13','DEN','82','19.2','6.6','3.4']]; track $index; let k = $index) {
              @for (v of r; track $index; let j = $index) {
                <text [attr.x]="30 + j * 36" [attr.y]="60 + k * 14" class="num">{{ v }}</text>
              }
            }
          }
          @case ('team-photo') {
            <rect x="8" y="4" width="224" height="88" rx="2" class="frame" />
            <rect x="16" y="11" width="208" height="74" class="photo" />
            @for (j of [0,1,2,3,4,5]; track j) {
              <g [attr.transform]="'translate(' + (40 + j * 32) + ' 22)'" [attr.class]="'kid' + (j === 2 ? ' named' : '')">
                <circle cx="0" cy="8" r="7" /><path d="M-13 30c0-8 6-13 13-13s13 5 13 13z" />
              </g>
            }
            @for (j of [0,1,2,3,4]; track j) {
              <g [attr.transform]="'translate(' + (56 + j * 32) + ' 44)'" [attr.class]="'kid front' + (j === 3 ? ' named' : '')">
                <circle cx="0" cy="8" r="8" /><path d="M-15 34c0-9 7-15 15-15s15 6 15 15z" />
              </g>
            }
          }
          @case ('pass-it-on') {
            <path d="M44 48H196" class="route dash" />
            @for (j of [0,1,2]; track j) {
              <g [attr.transform]="'translate(' + (88 + j * 32) + ' 48)'">
                <rect x="-13" y="-8" width="26" height="16" rx="8" class="link" [class.got]="j === 0" />
              </g>
            }
            <circle cx="30" cy="48" r="22" class="stop s0" /><text x="30" y="53" class="tv inv">A</text>
            <circle cx="210" cy="48" r="22" class="stop s2" /><text x="210" y="53" class="tv inv">B</text>
            <text x="120" y="86" class="cap">3 LINKS TO GO</text>
          }
          @case ('trophy-room') {
            <rect x="10" y="74" width="220" height="8" rx="2" class="shelf" />
            @for (j of [0,1,2]; track j) {
              <g [attr.transform]="'translate(' + (52 + j * 68) + ' ' + (j === 1 ? 4 : 18) + ') scale(' + (j === 1 ? 1.2 : 1) + ')'" class="cup" [class.won]="j !== 2">
                <path d="M-14 0h28v14a14 14 0 0 1-28 0z" /><path d="M-14 4h-7c0 7 3 11 8 12M14 4h7c0 7-3 11-8 12" class="handle" />
                <path d="M-3 28h6v10h-6zM-11 38h22v8h-22z" />
              </g>
              <text [attr.x]="52 + j * 68" y="93" class="cap">{{ ['ROY','MVP','DPOY'][j] }}</text>
            }
          }
          @case ('wrong-locker') {
            @for (j of [0,1,2,3]; track j) {
              <g [attr.transform]="'translate(' + (28 + j * 48) + ' 6)'" [attr.class]="'locker' + (j === 2 ? ' odd' : '')">
                <rect width="40" height="84" rx="2" />
                <path d="M8 10h24M8 15h24M8 20h24" class="vent" />
                <rect x="30" y="40" width="4" height="12" rx="1" class="handle" />
                <text x="20" y="74" class="cap" [class.ink-mustard]="j === 2">{{ j === 2 ? '?' : 12 + j }}</text>
              </g>
            }
          }
          @case ('draft-class') {
            @for (j of [0,1,2,3,4]; track j) {
              <text x="26" [attr.y]="17 + j * 17" class="cap pick">{{ j + 1 }}</text>
              <rect x="38" [attr.y]="5 + j * 17" [attr.width]="[160,120,176,104,140][j]" height="14" rx="3" [attr.class]="'plate ' + ['ok','miss','ok','close','miss'][j]" />
            }
            <text x="216" y="51" class="cap" transform="rotate(-90 216 48)">ROUND 1</text>
          }
          @case ('born-and-raised') {
            @for (s of usTiles; track $index) {
              <rect [attr.x]="47 + s[0] * 13" [attr.y]="4 + s[1] * 12" width="11" height="10" rx="1.5" [attr.class]="'st-tile ' + (s[2] || '')" />
            }
            <g transform="translate(150 22)" class="pin"><path d="M0 22S-9 12-9 6a9 9 0 0 1 18 0c0 6-9 16-9 16z" /><circle cx="0" cy="6" r="3.2" class="pin-dot" /></g>
          }
          @default {
            <rect x="6" y="8" width="228" height="80" rx="4" class="board" />
            @for (n of [['755','HR'],['2,632','GAMES'],['100','PTS']]; track $index; let j = $index) {
              <text [attr.x]="44 + j * 76" y="52" class="led">{{ n[0] }}</text>
              <text [attr.x]="44 + j * 76" y="72" class="cap ink-bar">{{ n[1] }}</text>
            }
          }
        }
      </svg>
    </ng-template>

    <!-- Direction B: the bits that turn a card into its object (patch, clip, vents, pin...). -->
    <ng-template #deco let-slug>
      @switch (slug) {
        @case ('letter-jacket') {
          <svg viewBox="0 0 80 88" class="patch"><path d="M6 4h68v62L40 84 6 66z" class="p-felt" /><path d="M11 9h58v54L40 78 11 63z" class="p-stitch" /><text x="40" y="58" class="p-letter">L</text></svg>
        }
        @case ('scouting-report') { <span class="clip"></span> }
        @case ('career-path') { <span class="big-no">23</span> }
        @case ('back-of-the-card') { <span class="name-row">NAME <i></i></span><span class="stat-rows"></span> }
        @case ('team-photo') {
          <svg viewBox="0 0 240 70" class="snap">
            <rect width="240" height="70" class="photo" />
            @for (j of [0,1,2,3,4,5,6]; track j) {
              <g [attr.transform]="'translate(' + (30 + j * 30) + ' 14)'" class="kid"><circle cx="0" cy="8" r="7" /><path d="M-13 56v-24c0-8 6-13 13-13s13 5 13 13v24z" /></g>
            }
          </svg>
        }
        @case ('pass-it-on') {
          <svg viewBox="0 0 112 40" class="chain">
            <circle cx="12" cy="20" r="10" class="end" />
            @for (j of [0,1,2,3]; track j) { <rect [attr.x]="20 + j * 18" y="13" width="26" height="14" rx="7" class="lnk" [class.alt]="j % 2" /> }
            <circle cx="100" cy="20" r="10" class="end far" />
          </svg>
        }
        @case ('trophy-room') {
          <svg viewBox="0 0 96 62" class="case">
            <rect x="0" y="54" width="96" height="8" rx="2" class="shelf" />
            @for (j of [0,1,2]; track j) {
              <g [attr.transform]="'translate(' + (18 + j * 30) + ' ' + (j === 1 ? 6 : 14) + ')'" class="cup"><path d="M-9 0h18v9a9 9 0 0 1-18 0z" /><path d="M-2 18h4v8h-4zM-7 26h14v8h-14z" /></g>
            }
          </svg>
          <span class="wood"></span>
        }
        @case ('wrong-locker') { <span class="vents"><i></i><i></i><i></i><i></i></span><span class="plate">13</span><span class="latch"></span> }
        @case ('draft-class') { <span class="on-clock">Pick 1</span> }
        @case ('born-and-raised') {
          <svg viewBox="0 0 70 70" class="map-pin"><circle cx="35" cy="62" r="7" class="pin-shadow" /><path d="M35 60S20 40 20 28a15 15 0 0 1 30 0c0 12-15 32-15 32z" class="pin-body" /><circle cx="35" cy="28" r="5.5" class="pin-dot" /></svg>
        }
        @default { <span class="ticker"><b>755</b><b>.406</b><b>2,632</b><b>100</b><b>23</b></span> }
      }
    </ng-template>

    <!-- Direction C: today's badge glyphs, drawn large as an emblem on the stock. -->
    <ng-template #glyph let-slug>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">
        @switch (slug) {
          @case ('letter-jacket') { <rect x="3.5" y="3.5" width="17" height="17" rx="2" /><path d="M9.5 7v10h5.5" stroke-width="2.2" /> }
          @case ('scouting-report') { <rect x="5" y="4.5" width="14" height="16.5" rx="1.5" /><path d="M9 3h6v3H9z" /><path d="M8.5 10.5h1.5M12 10.5h3.5M8.5 14h1.5M12 14h3.5M8.5 17.5h1.5M12 17.5h2" /> }
          @case ('career-path') { <path d="M9 3.5c.5 1.4 1.6 2.2 3 2.2s2.5-.8 3-2.2l5 2.3-1.8 4.4-2.2-.9V20.5H8V9.3l-2.2.9L4 5.8z" /><path d="M10.2 11h3.6l-2.4 6" /> }
          @case ('back-of-the-card') { <rect x="4.5" y="3" width="15" height="18" rx="1.5" /><path d="M7.5 6.5h9" stroke-width="2.4" /><path d="M7.5 11h2M11.5 11h5M7.5 14h2M11.5 14h5M7.5 17h2M11.5 17h3.5" /> }
          @case ('team-photo') { <rect x="3" y="5" width="18" height="14" rx="1.5" /><circle cx="8" cy="10" r="1.6" /><circle cx="12" cy="9.5" r="1.6" /><circle cx="16" cy="10" r="1.6" /><path d="M5.5 16.5c.4-2 1.4-3 2.5-3s2.1 1 2.5 3M9.5 16c.4-2 1.4-3 2.5-3s2.1 1 2.5 3M13.5 16.5c.4-2 1.4-3 2.5-3s2.1 1 2.5 3" /> }
          @case ('pass-it-on') { <path d="M6 17.5 12 7l6 10.5" stroke-dasharray="2.2 2" /><circle cx="6" cy="17.5" r="2.4" /><circle cx="12" cy="7" r="2.4" /><circle cx="18" cy="17.5" r="2.4" /> }
          @case ('trophy-room') { <path d="M8 4h8v5a4 4 0 0 1-8 0z" /><path d="M8 6H5.5c0 2.2 1.1 3.5 2.8 3.8M16 6h2.5c0 2.2-1.1 3.5-2.8 3.8" /><path d="M12 13v3.5M9 20.5h6M10 17h4v3.5h-4z" /> }
          @case ('wrong-locker') { <rect x="4" y="3" width="7.5" height="18" rx="1" /><rect x="12.5" y="3" width="7.5" height="18" rx="1" /><path d="M6 6.5h3.5M6 8.5h3.5M14.5 6.5h3.5M14.5 8.5h3.5M9.5 13v2M14.5 13v2" /> }
          @case ('draft-class') { <path d="M5 4.5h14M5 9.5h14M5 14.5h14M5 19.5h14" /><rect x="4" y="7.6" width="16" height="3.8" rx="1" /> }
          @case ('born-and-raised') { <path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.4" /> }
          @default { <path d="M4 20.5h16" /><rect x="5.5" y="12" width="3" height="8.5" /><rect x="10.5" y="6" width="3" height="14.5" /><rect x="15.5" y="9.5" width="3" height="11" /> }
        }
      </svg>
    </ng-template>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; }
    .intro { margin: 0 0 var(--space-7); max-width: 760px; }
    .intro h1 { margin: 6px 0 0; font: 400 clamp(26px, 5vw, 40px)/1.1 var(--display); }
    .dirs { display: flex; flex-wrap: wrap; gap: 8px; margin: var(--space-4) 0 var(--space-3); }
    .dirs a {
      padding: 6px 14px; border: 2px solid var(--navy); border-radius: var(--radius-pill); color: var(--navy);
      font-weight: 700; font-size: var(--fs-sm); text-decoration: none; background: var(--surface);
    }
    .dirs a.on { background: var(--navy); color: var(--cream); }
    .line { margin: 0; color: var(--muted); font-size: var(--fs-md); }

    /* ---------- The grid and the parts every direction keeps (copied from the home page) ---------- */
    .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 22px 18px; }
    @media (min-width: 761px) {
      .grid > .card { grid-column: span 2; }
      .grid > .card:nth-child(3n+1):nth-last-child(2), .grid > .card:nth-child(3n+1):nth-last-child(2) ~ .card,
      .grid > .card:nth-child(3n+1):nth-last-child(4), .grid > .card:nth-child(3n+1):nth-last-child(4) ~ .card { grid-column: span 3; }
    }
    @media (max-width: 760px) {
      .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .grid > .card:first-child:nth-last-child(odd) { grid-column: 1 / -1; }
    }
    @media (max-width: 500px) {
      .grid { grid-template-columns: minmax(0, 1fr); gap: 20px; }
      .grid > .card { padding: 16px 16px 18px; }
    }
    .card {
      position: relative; isolation: isolate; min-height: 220px; padding: 22px 20px 20px; display: flex; flex-direction: column; gap: 6px;
      background: var(--surface); border: 6px solid var(--trim); border-radius: var(--radius-lg); color: var(--navy);
      box-shadow: inset 0 0 0 2px var(--cream), inset 0 0 0 4px var(--navy), var(--card-lift);
    }
    .no { font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: .12em; color: var(--muted); }
    h2 { margin: 8px 0 0; font: 400 var(--fs-lg)/1.15 var(--display); }
    .card p { margin: 0; flex: 1; color: var(--muted); font-size: var(--fs-md); line-height: 1.3; }
    .badge {
      align-self: flex-start; margin-top: 10px; padding: 3px 12px; border: 2px solid var(--navy); border-radius: var(--radius-pill);
      font-size: var(--fs-xs); font-weight: 700; text-transform: uppercase; letter-spacing: .06em; background: var(--surface); color: var(--navy);
    }
    .leagues { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-top: 12px; position: relative; z-index: 2; }
    .badge.league {
      margin: 0; align-self: stretch; min-height: 50px; padding: 5px 6px 6px; border-radius: var(--radius-lg);
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; text-align: center; box-shadow: 2px 2px 0 var(--navy);
    }
    .league .lg { display: inline-flex; align-items: center; gap: 6px; font: 400 var(--fs-sm)/1 var(--display); letter-spacing: .06em; }
    .leagues.odd > :first-child { grid-column: 1 / -1; flex-direction: row; gap: 10px; }
    .badge.playing { background: var(--close); color: var(--close-ink); }
    .badge.done { background: var(--ok); color: var(--ok-ink); }
    .badge.done.missed { background: var(--miss); color: var(--miss-ink); }
    .ball { display: block; width: 18px; height: 18px; border-radius: 50%; border: 1.5px solid var(--navy); background: var(--ball-basketball); }
    .ball.NFL { background: var(--ball-football); border-radius: 50% / 34%; transform: rotate(-38deg); height: 13px; }
    .ball.MLB { background: var(--ball-baseball); }
    .ball.NHL { background: var(--ball-puck-top); border-radius: 50% / 36%; height: 11px; box-shadow: 0 3px 0 var(--ball-puck); }
    .set-no {
      position: absolute; right: 16px; bottom: -13px; padding: 2px 7px 1px; border: 2px solid var(--trim); border-radius: var(--radius-sm);
      background: var(--surface); color: var(--navy); font: 400 var(--fs-xs)/1.2 var(--display); letter-spacing: .06em; z-index: 3;
    }

    /* SVG ink shared by A's scenes and B's decorations. Every colour is a theme variable, so night mode follows. */
    :where(svg text) { font-family: var(--display); text-anchor: middle; fill: var(--navy); }
    .t { stroke: var(--navy); stroke-width: 1.5; }
    .t.ok { fill: var(--ok); } .t.close { fill: var(--close); } .t.miss { fill: var(--miss); stroke: var(--miss-line); }
    .t.empty { fill: var(--surface); } .t.cur { stroke-width: 2.5; }
    .tl { font-size: 20px; } .tv { font-size: 12px; }
    .tl.inv, .tv.inv { fill: var(--ok-ink); }
    .cap { font: 700 8px var(--font); letter-spacing: .12em; fill: var(--muted); }
    .cap.l { text-anchor: start; }
    .num { font: 700 11px var(--font); fill: var(--navy); }
    .route { stroke: var(--navy); stroke-width: 3; fill: none; }
    .route.dash { stroke-dasharray: 6 5; }
    .chev { stroke: var(--navy); stroke-width: 2; fill: none; }
    .stop { stroke: var(--navy); stroke-width: 2; }
    .stop.s0 { fill: var(--teal); } .stop.s1 { fill: var(--red); } .stop.s2 { fill: var(--gold); }
    .stop.q { fill: var(--surface); stroke-dasharray: 4 3; }
    .band { fill: var(--mustard); } .ink-band { fill: var(--mustard-ink); }
    .redact { fill: var(--print-navy); }
    .frame { fill: var(--navy); } .ink-frame { fill: var(--cream); }
    .photo { fill: var(--tan); }
    .kid { fill: var(--miss-line); } .kid.front { fill: #7d7255; } .kid.named { fill: var(--teal); }
    .link { fill: none; stroke: var(--navy); stroke-width: 3; } .link.got { stroke: var(--teal); stroke-width: 4; }
    .shelf { fill: var(--gold); }
    .cup { fill: var(--miss); stroke: var(--navy); stroke-width: 1.5; } .cup.won { fill: var(--mustard); }
    .cup .handle { fill: none; }
    .locker rect:first-child { fill: var(--surface-2); stroke: var(--navy); stroke-width: 1.5; }
    .locker.odd rect:first-child { fill: var(--mustard); }
    .vent { stroke: var(--navy); stroke-width: 2; } .locker .handle { fill: var(--navy); }
    .ink-mustard { fill: var(--mustard-ink); font-size: 16px; }
    .plate { stroke: var(--navy); stroke-width: 1.2; }
    .plate.ok { fill: var(--ok); } .plate.close { fill: var(--close); } .plate.miss { fill: var(--miss); stroke: var(--miss-line); }
    .pick { font-size: 10px; fill: var(--navy); }
    .st-tile { fill: var(--surface); stroke: var(--navy); stroke-width: .8; } .st-tile.ok { fill: var(--teal); } .st-tile.near { fill: var(--mustard); }
    .pin path { fill: var(--red); stroke: var(--navy); stroke-width: 1.5; } .pin-dot { fill: var(--cream); }
    .board { fill: var(--bar-bg); stroke: var(--navy); stroke-width: 2; }
    .led { font-size: 22px; fill: var(--mustard); }
    .ink-bar { fill: var(--bar-ink); opacity: .8; }

    /* ---------- A · Art window ---------- */
    .a .card { padding-top: 24px; }
    .a .art {
      position: relative; margin: 0 0 2px; border-radius: var(--radius-md); background: var(--surface-2);
      box-shadow: inset 0 0 0 2px var(--navy); padding: 8px 6px 4px;
      background-image: radial-gradient(var(--halftone) 1px, transparent 1.2px); background-size: 6px 6px;
    }
    .a .scene { display: block; width: 100%; height: 96px; }
    .a .kind-tag {
      position: absolute; right: 10px; top: -11px; padding: 2px 8px; background: var(--trim); color: var(--cream);
      border: 2px solid var(--navy); border-radius: var(--radius-sm); font: 700 var(--fs-2xs)/1.2 var(--font); text-transform: uppercase; letter-spacing: .12em;
    }
    .a .g-career-path .kind-tag, .a .g-wrong-locker .kind-tag { color: var(--mustard-ink); }
    .a .g-numbers-dont-lie .kind-tag { color: var(--stock); }
    .a h2 { margin-top: 8px; }

    /* ---------- B · The object itself ---------- */
    .b .deco { position: absolute; inset: 0; pointer-events: none; z-index: -1; }
    .b .card > :not(.deco):not(.set-no) { position: relative; }

    .b .g-letter-jacket { background: var(--red); color: var(--cream); border-color: var(--navy); box-shadow: inset 0 0 0 3px var(--cream), inset 0 0 0 5px var(--navy), var(--card-lift); }
    .b .g-letter-jacket::before { content: ""; position: absolute; inset: auto 0 0; height: 26px; z-index: -1;
      background: linear-gradient(var(--red) 0 4px, var(--cream) 4px 9px, var(--navy) 9px 14px, var(--cream) 14px 19px, var(--red) 19px); border-radius: 0 0 var(--radius-sm) var(--radius-sm); }
    .b .g-letter-jacket .no, .b .g-letter-jacket p { color: var(--cream); opacity: .9; }
    .b .g-letter-jacket h2 { padding-right: 84px; }
    .b .g-letter-jacket p { padding-right: 84px; flex: 1; }
    .b .g-letter-jacket .badge { margin-bottom: 22px; }
    .b .patch { position: absolute; right: 16px; top: 14px; width: 80px; transform: rotate(4deg); filter: drop-shadow(2px 3px 0 rgb(0 0 0 / .25)); }
    .p-felt { fill: var(--cream); stroke: var(--navy); stroke-width: 2; }
    .p-stitch { fill: var(--mustard); stroke: var(--navy); stroke-width: 1.5; stroke-dasharray: 3 2.5; }
    .p-letter { font-size: 52px; fill: var(--navy); }

    .b .g-scouting-report { border: 10px solid #8a5a2b; border-radius: 14px; padding-top: 34px; box-shadow: inset 0 0 0 2px var(--navy), var(--card-lift);
      background: var(--surface) repeating-linear-gradient(transparent 0 25px, rgb(31 111 107 / .22) 25px 26px) 0 58px / 100% 100% no-repeat; }
    .b .g-scouting-report::before { content: ""; position: absolute; top: 0; bottom: 0; left: 30px; width: 2px; background: rgb(185 45 34 / .45); z-index: -1; }
    .b .g-scouting-report > :not(.deco):not(.set-no) { margin-left: 22px; }
    .b .g-scouting-report .leagues { margin-left: 22px; }
    .b .clip { position: absolute; top: -18px; left: 50%; width: 92px; height: 34px; transform: translateX(-50%);
      background: linear-gradient(#c9ccd2, #8d939c); border: 2px solid var(--print-navy); border-radius: 8px 8px 14px 14px; box-shadow: 0 3px 0 rgb(0 0 0 / .2); }
    .b .clip::before { content: ""; position: absolute; top: 6px; left: 50%; width: 26px; height: 8px; transform: translateX(-50%); border-radius: 4px; background: var(--print-navy); }
    .b .g-scouting-report .set-no { border-color: #8a5a2b; }

    .b .g-career-path { overflow: hidden;
      background: linear-gradient(90deg, var(--mustard) 0 10px, var(--navy) 10px 16px, var(--mustard) 16px 22px, transparent 22px calc(100% - 22px), var(--mustard) calc(100% - 22px) calc(100% - 16px), var(--navy) calc(100% - 16px) calc(100% - 10px), var(--mustard) calc(100% - 10px)), var(--surface);
      padding-left: 36px; padding-right: 36px; }
    .b .g-career-path .big-no { position: absolute; right: 30px; top: 6px; font: 400 96px/1 var(--display); color: transparent; -webkit-text-stroke: 3px var(--mustard); opacity: .4; }
    .b .g-career-path { overflow: visible; }

    .b .g-back-of-the-card { background: var(--surface-2); border-color: var(--gold); padding-top: 54px; }
    .b .g-back-of-the-card .name-row { position: absolute; left: 10px; right: 10px; top: 10px; height: 30px; display: flex; align-items: center; gap: 10px; padding: 0 12px;
      background: var(--mustard); color: var(--mustard-ink); font: 700 var(--fs-2xs)/1 var(--font); letter-spacing: .14em; border-radius: var(--radius-sm); }
    .b .g-back-of-the-card .name-row i { flex: 0 1 140px; height: 13px; background: var(--print-navy); }
    .b .g-back-of-the-card .stat-rows { position: absolute; left: 10px; right: 10px; top: 46px; bottom: 10px;
      background: repeating-linear-gradient(transparent 0 21px, rgb(29 43 83 / .12) 21px 22px), repeating-linear-gradient(90deg, transparent 0 56px, rgb(29 43 83 / .07) 56px 57px); }
    :host-context([data-theme="dark"]) .b .g-back-of-the-card .stat-rows { background: repeating-linear-gradient(transparent 0 21px, rgb(241 230 200 / .1) 21px 22px), repeating-linear-gradient(90deg, transparent 0 56px, rgb(241 230 200 / .06) 56px 57px); }

    .b .g-team-photo { border: 12px solid var(--print-navy); border-radius: 4px; text-align: center; align-items: center; padding-top: 98px;
      box-shadow: inset 0 0 0 10px var(--surface), inset 0 0 0 12px var(--tan), var(--card-lift); }
    .b .g-team-photo .snap { position: absolute; left: 22px; right: 22px; top: 22px; width: calc(100% - 44px); height: 70px; }
    .b .g-team-photo .snap .kid { fill: #8a7a52; }
    .b .g-team-photo .leagues { align-self: stretch; }
    .b .g-team-photo h2 { margin-top: 4px; }
    .b .g-team-photo .no { order: 0; }
    .b .g-team-photo .set-no { border-color: var(--print-navy); }

    .b .g-pass-it-on { background: radial-gradient(circle at 100% 0, rgb(31 111 107 / .12) 0 90px, transparent 91px), var(--surface); }
    .b .g-pass-it-on h2 { padding-right: 100px; }
    .b .g-pass-it-on .chain { position: absolute; right: 14px; top: 16px; width: 112px; transform: rotate(-8deg); }
    .lnk { fill: none; stroke: var(--teal); stroke-width: 3.5; } .lnk.alt { stroke: var(--navy); }
    .end { fill: var(--teal); stroke: var(--navy); stroke-width: 2; } .end.far { fill: var(--gold); }

    .b .g-trophy-room { background: linear-gradient(115deg, transparent 0 55%, rgb(255 255 255 / .35) 55% 62%, transparent 62%), var(--surface); padding-bottom: 34px; }
    .b .g-trophy-room h2, .b .g-trophy-room p { padding-right: 96px; }
    .b .case { position: absolute; right: 16px; top: 14px; width: 104px; }
    :host-context([data-theme="dark"]) .b .g-trophy-room { background: linear-gradient(115deg, transparent 0 55%, rgb(255 255 255 / .05) 55% 62%, transparent 62%), var(--surface); }
    .b .wood { position: absolute; left: 4px; right: 4px; bottom: 4px; height: 16px; border-radius: 0 0 4px 4px;
      background: repeating-linear-gradient(90deg, #8a5a2b 0 30px, #7a4e24 30px 34px, #946232 34px 70px); box-shadow: inset 0 3px 0 rgb(0 0 0 / .2); }

    .b .g-wrong-locker { background: linear-gradient(90deg, rgb(0 0 0 / .05) 0 50%, transparent 50%), var(--mustard); color: var(--mustard-ink); border-color: var(--navy); padding-right: 46px; }
    .b .g-wrong-locker .no, .b .g-wrong-locker p { color: var(--mustard-ink); opacity: .85; }
    .b .g-wrong-locker h2, .b .g-wrong-locker p { padding-right: 70px; }
    .b .vents { position: absolute; right: 54px; top: 20px; display: grid; gap: 5px; }
    .b .vents i { display: block; width: 58px; height: 6px; border-radius: 3px; background: rgb(12 19 36 / .55); }
    .b .plate { position: absolute; right: 64px; top: 66px; padding: 1px 8px; background: var(--gold); color: #1b1300; border: 2px solid #1b1300; border-radius: 3px; font: 400 var(--fs-xs)/1.2 var(--display); }
    .b .latch { position: absolute; right: 16px; top: 40%; width: 10px; height: 54px; border-radius: 5px; background: #1b1300; box-shadow: inset 2px 0 0 rgb(255 255 255 / .25); }
    .b .g-wrong-locker .set-no { border-color: var(--navy); }

    .b .g-draft-class { background: repeating-linear-gradient(transparent 0 34px, rgb(246 236 210 / .08) 34px 36px), var(--bar-bg); color: var(--bar-ink); border-color: var(--teal); }
    .b .g-draft-class .no { color: var(--mustard); }
    .b .g-draft-class p { color: var(--bar-ink); opacity: .85; }
    .b .g-draft-class h2 { padding-right: 70px; }
    .b .on-clock { position: absolute; right: 14px; top: 16px; padding: 6px 10px; background: var(--mustard); color: #1b1300; border-radius: 3px; transform: rotate(3deg);
      font: 400 var(--fs-sm)/1 var(--display); box-shadow: 2px 2px 0 rgb(0 0 0 / .35); }
    .b .g-draft-class .badge { box-shadow: 2px 2px 0 rgb(0 0 0 / .4); }

    .b .g-born-and-raised { background:
      repeating-radial-gradient(circle at 85% 18%, transparent 0 14px, rgb(31 111 107 / .16) 14px 15.5px), var(--surface); }
    .b .g-born-and-raised h2, .b .g-born-and-raised p { padding-right: 60px; }
    .b .map-pin { position: absolute; right: 16px; top: 4px; width: 70px; }
    .pin-shadow { fill: rgb(0 0 0 / .18); } .pin-body { fill: var(--red); stroke: var(--print-navy); stroke-width: 2; }

    .b .g-numbers-dont-lie { background: var(--bar-bg); color: var(--bar-ink); border-color: var(--mustard); padding-top: 64px; }
    .b .g-numbers-dont-lie .no { color: var(--mustard); }
    .b .g-numbers-dont-lie p { color: var(--bar-ink); opacity: .85; }
    .b .ticker { position: absolute; left: 12px; right: 12px; top: 12px; height: 40px; display: flex; gap: 22px; align-items: center; overflow: hidden; padding: 0 12px;
      background: #05080f; border-radius: 4px; box-shadow: inset 0 0 0 2px rgb(224 165 38 / .4); }
    .b .ticker b { font: 400 24px/1 var(--display); color: #ffb627; letter-spacing: .06em; text-shadow: 0 0 6px rgb(255 182 39 / .6);
      -webkit-mask: repeating-linear-gradient(transparent 0 1px, #000 1px 3px); mask: repeating-linear-gradient(transparent 0 1px, #000 1px 3px); }

    @media (max-width: 500px) {
      .b .patch { width: 62px; right: 12px; }
      .b .g-letter-jacket h2, .b .g-letter-jacket p { padding-right: 64px; }
      .b .g-letter-jacket p { padding-right: 0; }
      .b .g-trophy-room h2, .b .g-trophy-room p { padding-right: 0; }
      .b .g-trophy-room h2 { padding-right: 80px; }
      .b .case { width: 80px; }
      .b .g-wrong-locker h2 { padding-right: 70px; } .b .g-wrong-locker p { padding-right: 0; }
      .b .plate { top: 50px; right: 14px; } .b .latch { top: auto; bottom: 120px; }
      .b .g-career-path .big-no { font-size: 80px; opacity: .3; }
      .b .g-born-and-raised p { padding-right: 0; }
      .b .g-pass-it-on .chain { width: 84px; }
      .b .g-pass-it-on h2 { padding-right: 80px; }
      .b .g-career-path { padding-left: 30px; padding-right: 30px; }
      .b .g-scouting-report > :not(.deco):not(.set-no), .b .g-scouting-report .leagues { margin-left: 16px; }
      .b .g-team-photo { padding-top: 92px; }
    }

    /* ---------- C · Pattern stock ---------- */
    .c .card { overflow: hidden; }
    .c .emblem { position: absolute; right: -26px; top: -22px; width: 150px; height: 150px; color: var(--trim); opacity: .22; transform: rotate(-12deg); z-index: -1; }
    .c .emblem svg { width: 100%; height: 100%; }
    .c .ribbon { align-self: flex-start; margin-left: -26px; padding: 3px 14px 3px 26px; background: var(--trim); color: var(--cream);
      font: 700 var(--fs-2xs)/1.3 var(--font); text-transform: uppercase; letter-spacing: .14em; clip-path: polygon(0 0, 100% 0, calc(100% - 8px) 50%, 100% 100%, 0 100%); }
    .c .g-career-path .ribbon, .c .g-wrong-locker .ribbon { color: var(--mustard-ink); }
    .c .g-numbers-dont-lie .ribbon { color: var(--stock); }
    .c h2 { font-size: var(--fs-xl); }
    .c .set-no { bottom: 8px; }
    .c .card { padding-bottom: 28px; }
    .c .g-letter-jacket { background: repeating-linear-gradient(0deg, transparent 0 28px, rgb(185 45 34 / .08) 28px 30px), repeating-linear-gradient(90deg, transparent 0 28px, rgb(185 45 34 / .08) 28px 30px), var(--surface); }
    .c .g-scouting-report { background: repeating-linear-gradient(transparent 0 23px, rgb(31 111 107 / .14) 23px 24px), var(--surface); }
    .c .g-career-path { background: repeating-linear-gradient(90deg, transparent 0 18px, rgb(224 165 38 / .14) 18px 26px), var(--surface); }
    .c .g-back-of-the-card { background: repeating-linear-gradient(transparent 0 19px, rgb(184 134 11 / .14) 19px 20px), repeating-linear-gradient(90deg, transparent 0 48px, rgb(184 134 11 / .1) 48px 49px), var(--surface); }
    .c .g-team-photo { background: radial-gradient(circle at 50% 40%, rgb(185 45 34 / .09) 0 9px, transparent 10px) 0 0 / 36px 36px, var(--surface); }
    .c .g-pass-it-on { background: radial-gradient(circle, transparent 7px, rgb(31 111 107 / .13) 7px 9px, transparent 9px) 0 0 / 30px 22px, var(--surface); }
    .c .g-trophy-room { background: repeating-linear-gradient(transparent 0 58px, rgb(184 134 11 / .16) 58px 62px), var(--surface); }
    .c .g-wrong-locker { background: repeating-linear-gradient(90deg, transparent 0 46px, rgb(224 165 38 / .2) 46px 48px), repeating-linear-gradient(transparent 0 6px, rgb(224 165 38 / .1) 6px 9px) 0 0 / 100% 40px no-repeat, var(--surface); }
    .c .g-draft-class { background: repeating-linear-gradient(transparent 0 30px, rgb(31 111 107 / .12) 30px 34px), var(--surface); }
    .c .g-born-and-raised { background: repeating-radial-gradient(circle at 80% 20%, transparent 0 16px, rgb(31 111 107 / .13) 16px 17.5px), var(--surface); }
    .c .g-numbers-dont-lie { background: radial-gradient(rgb(29 43 83 / .12) 1.2px, transparent 1.6px) 0 0 / 7px 7px, var(--surface); }
  `,
})
export class HomeCardsMock {
  protected readonly cards = CARDS;
  protected readonly directions = DIRECTIONS;
  protected readonly dir = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((q) => (q.get('d') as Direction) || 'a')), { initialValue: 'a' as Direction });
  protected readonly current = computed(() => DIRECTIONS.find((d) => d.id === this.dir()) ?? DIRECTIONS[0]);

  /** A rough tile map of the lower 48: [column, row, state]. */
  protected readonly usTiles: [number, number, string?][] = [
    [10, 0], [9, 1], [10, 1],
    [0, 2], [1, 2], [2, 2], [3, 2], [4, 2], [6, 2], [8, 2], [9, 2], [10, 2],
    [0, 3], [1, 3], [2, 3], [3, 3], [4, 3], [5, 3], [6, 3], [7, 3], [8, 3], [9, 3, 'ok'],
    [0, 4], [1, 4], [2, 4], [3, 4], [4, 4], [5, 4], [6, 4], [7, 4, 'near'], [8, 4], [9, 4],
    [1, 5], [2, 5], [3, 5], [4, 5], [5, 5], [6, 5], [7, 5], [8, 5],
    [3, 6], [4, 6, 'ok'], [5, 6], [6, 6], [7, 6], [8, 6],
    [4, 7], [8, 7],
  ];
}
