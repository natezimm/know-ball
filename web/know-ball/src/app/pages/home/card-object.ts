import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * The pieces that turn a home card into its game's object: a chenille patch on Letter Jacket, a clipboard clip on
 * Scouting Report, a locker door's vents, the LED ticker on Numbers Don't Lie. It fills the card behind the text
 * (z-index -1 inside the card's isolated stack, above the foil), so the card's stretched play link still covers it.
 * The card's own stock (felt, paper, board) is styled by the home page; this draws only what sits on it.
 * Colours are theme variables, except real materials (wood, steel, an LED) that look the same by night.
 */
@Component({
  selector: 'app-card-object',
  host: { 'aria-hidden': 'true' },
  template: `
    @switch (game()) {
      @case ('letter-jacket') {
        <span class="felt"></span>
        <svg class="patch" viewBox="0 0 84 96">
          <path d="M6 6h72v64L42 92 6 70z" class="p-felt" />
          <path d="M12 12h60v54L42 85 12 66z" class="p-inner" />
          <path d="M17 17h50v46L42 79 17 63z" class="p-stitch" />
          <text x="42" y="66" class="p-chenille">L</text>
          <text x="42" y="66" class="p-letter">L</text>
          <path d="M66 4l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z" class="p-star" />
        </svg>
        <span class="rib"></span>
      }
      @case ('scouting-report') {
        <span class="clip"><i></i></span>
        <span class="grade">A+</span>
        <span class="corner"></span>
      }
      @case ('career-path') {
        <span class="mesh"></span>
        <svg class="collar" viewBox="0 0 64 20"><path d="M0 0h64L32 20z" class="c-out" /><path d="M8 0h48L32 14z" class="c-mid" /><path d="M15 0h34L32 9z" class="c-in" /></svg>
        <span class="big-no" data-n="23">23</span>
      }
      @case ('back-of-the-card') {
        <span class="name-row">Name <i></i></span>
        <span class="stat-rows"></span>
        <span class="flecks"></span>
      }
      @case ('team-photo') {
        <svg class="snap" viewBox="0 0 240 70" preserveAspectRatio="xMidYMid slice">
          <defs>
            <linearGradient id="kb-sepia" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="s-top" /><stop offset="1" class="s-bottom" /></linearGradient>
          </defs>
          <rect width="240" height="70" fill="url(#kb-sepia)" />
          <path d="M84 4h72l-6 7 6 7H84l6-7z" class="banner" />
          @for (j of [0, 1, 2, 3, 4, 5, 6]; track j) {
            <g [attr.transform]="'translate(' + (30 + j * 30) + ' 20)'" class="kid"><circle cx="0" cy="7" r="6.5" /><path d="M-12 50v-22c0-7 5.5-12 12-12s12 5 12 12v22z" /></g>
          }
          @for (j of [0, 1, 2, 3, 4, 5]; track j) {
            <g [attr.transform]="'translate(' + (45 + j * 30) + ' 36)'" class="kid front"><circle cx="0" cy="7" r="7" /><path d="M-13 40v-16c0-7 6-12 13-12s13 5 13 12v16z" /></g>
          }
          <path d="M150 0h34l-60 70H90z" class="glare" />
          <rect width="240" height="70" class="flash" />
        </svg>
      }
      @case ('pass-it-on') {
        <svg class="chain" viewBox="0 0 140 48">
          <circle cx="16" cy="24" r="14" class="end" /><path d="M7 33c0-5 4-8 9-8s9 3 9 8M16 22a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z" class="who" />
          @for (j of [0, 1, 2, 3]; track j) {
            <rect [attr.x]="28 + j * 20" y="16" width="32" height="16" rx="8" class="lnk" [class.alt]="j % 2" [style.--i]="j" />
          }
          <circle cx="124" cy="24" r="14" class="end far" /><path d="M115 33c0-5 4-8 9-8s9 3 9 8M124 22a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z" class="who" />
        </svg>
      }
      @case ('trophy-room') {
        <span class="spot"></span>
        <svg class="case" viewBox="0 0 110 72">
          <defs>
            <linearGradient id="kb-gold" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#c58f12" /><stop offset=".45" stop-color="#f6d56b" /><stop offset="1" stop-color="#b07c0c" /></linearGradient>
          </defs>
          <rect x="0" y="60" width="110" height="7" rx="2" class="shelf" />
          @for (j of [0, 1, 2]; track j) {
            <g [attr.transform]="'translate(' + (21 + j * 34) + ' ' + (j === 1 ? 4 : 14) + ') scale(' + (j === 1 ? 1.15 : 1) + ')'" class="cup">
              <path d="M-11 0h22v11a11 11 0 0 1-22 0z" /><path d="M-11 3h-5c0 5 2 8 6 9M11 3h5c0 5-2 8-6 9" class="ear" />
              <path d="M-2.5 22h5v8h-5zM-9 30h18v8h-18z" />
            </g>
          }
        </svg>
        <span class="wood"></span>
      }
      @case ('wrong-locker') {
        <span class="vents"><i></i><i></i><i></i><i></i></span>
        <span class="plate">13</span>
        <span class="dial"><i></i></span>
      }
      @case ('draft-class') {
        <span class="pick"><b>1</b>Round 1</span>
      }
      @case ('born-and-raised') {
        <svg class="map" viewBox="0 0 146 98">
          @for (t of states; track $index) { <rect [attr.x]="t[0] * 13" [attr.y]="t[1] * 12" width="11" height="10" rx="1.5" class="state" [class.home]="t[0] === 8 && t[1] === 3" /> }
        </svg>
        <svg class="map-pin" viewBox="0 0 70 70"><ellipse cx="35" cy="63" rx="8" ry="3.5" class="pin-shadow" /><g class="pin-drop"><path d="M35 60S20 40 20 28a15 15 0 0 1 30 0c0 12-15 32-15 32z" class="pin-body" /><circle cx="35" cy="28" r="5.5" class="pin-dot" /></g></svg>
      }
      @case ('who-had-more') {
        <span class="bars"><i class="more"></i><b>VS</b><i class="less"></i></span>
      }
      @case ('home-field') {
        <svg class="park" viewBox="0 0 120 100">
          <path d="M60 94L10 44a71 71 0 0 1 100 0z" class="outfield" />
          <path d="M60 90L38 68l22-22 22 22z" class="infield" />
          <path d="M60 90L38 68l22-22 22 22z" class="lines" />
          <rect x="57" y="43" width="6" height="6" class="base" transform="rotate(45 60 46)" />
          <g class="flag"><line x1="96" y1="8" x2="96" y2="38" /><path d="M96 8l20 6-20 6z" /></g>
        </svg>
      }
      @case ('both-benches') {
        <svg class="nine" viewBox="0 0 64 64">
          @for (j of [0, 1, 2]; track j) {
            <circle [attr.cx]="27 + j * 14" cy="7" r="5" class="tm" [class.alt]="j % 2" />
            <circle cx="7" [attr.cy]="27 + j * 14" r="5" class="tm" [class.alt]="(j + 1) % 2" />
          }
          @for (k of [0, 1, 2, 3, 4, 5, 6, 7, 8]; track k) {
            <rect [attr.x]="21 + (k % 3) * 14" [attr.y]="21 + (k - (k % 3)) / 3 * 14" width="12" height="12" rx="2" class="sq" [class.on]="k === 0 || k === 4 || k === 5 || k === 7" />
          }
        </svg>
        <span class="plank"></span>
      }
      @case ('numbers-dont-lie') {
        <span class="ticker"><span class="track">@for (n of famous; track $index) {<b>{{ n }}</b>}@for (n of famous; track $index) {<b>{{ n }}</b>}</span></span>
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { position: absolute; inset: 0; z-index: -1; pointer-events: none; overflow: visible; }
    svg { display: block; }
    text { font-family: var(--display); text-anchor: middle; }
    span, svg, i, b { transition: transform var(--dur-base) var(--ease-spring); }

    /* Letter Jacket: wool felt, a chenille patch with a pin, and a knit cuff. */
    .felt { position: absolute; inset: 0; border-radius: inherit; opacity: .5;
      background: radial-gradient(rgb(0 0 0 / .12) .6px, transparent 1px) 0 0 / 5px 5px, radial-gradient(rgb(255 255 255 / .1) .6px, transparent 1px) 2px 3px / 7px 7px; }
    .patch { position: absolute; right: 14px; top: 12px; width: 84px; transform: rotate(4deg); filter: drop-shadow(2px 3px 0 rgb(0 0 0 / .28)); }
    .p-felt { fill: var(--cream); stroke: var(--navy); stroke-width: 2; }
    .p-inner { fill: var(--mustard); }
    .p-stitch { fill: none; stroke: var(--navy); stroke-width: 1.4; stroke-dasharray: 3 2.5; opacity: .7; }
    .p-chenille { font-size: 56px; fill: var(--cream); stroke: var(--cream); stroke-width: 7; stroke-linejoin: round; }
    .p-letter { font-size: 56px; fill: var(--navy); }
    .p-star { fill: #f6d56b; stroke: #1b1300; stroke-width: 1.2; stroke-linejoin: round; }
    .rib { position: absolute; left: 0; right: 0; bottom: 0; height: 26px; border-radius: 0 0 var(--radius-sm) var(--radius-sm);
      background: repeating-linear-gradient(90deg, rgb(0 0 0 / .14) 0 2px, transparent 2px 5px); }
    :host-context(.card:hover) .patch { transform: rotate(-3deg) translateY(-3px) scale(1.04); }

    /* Scouting Report: the clip, a grade in red pen and a folded corner. */
    .clip { position: absolute; top: -18px; left: 50%; width: 96px; height: 36px; transform: translateX(-50%);
      background: linear-gradient(#e2e5ea, #9aa1ab 60%, #7d848f); border: 2px solid var(--print-navy); border-radius: 8px 8px 16px 16px; box-shadow: 0 4px 0 rgb(0 0 0 / .2); }
    .clip i { position: absolute; top: 7px; left: 50%; width: 28px; height: 9px; transform: translateX(-50%); border-radius: 5px; background: var(--print-navy); }
    .clip::before, .clip::after { content: ""; position: absolute; bottom: 7px; width: 7px; height: 7px; border-radius: 50%; background: radial-gradient(circle at 35% 35%, #fff, #6b717a); }
    .clip::before { left: 12px; } .clip::after { right: 12px; }
    .grade { position: absolute; right: 16px; top: 22px; padding: 2px 9px 0; border: 2.5px solid var(--red); border-radius: 50% 46% 52% 44%;
      color: var(--red); font: 400 var(--fs-2xl)/1.1 var(--script); transform: rotate(-10deg); opacity: .9; }
    .corner { position: absolute; left: 0; bottom: 0; width: 26px; height: 26px; border-radius: 0 0 0 var(--radius-sm);
      background: linear-gradient(45deg, var(--board-wood) 0 50%, var(--surface-2) 50%); box-shadow: 2px -2px 3px rgb(0 0 0 / .15); }
    :host-context(.card:hover) .clip { transform: translateX(-50%) translateY(2px); }
    :host-context(.card:hover) .grade { transform: rotate(-4deg) scale(1.08); }

    /* Career Path: mesh, a V-neck collar and a tackle-twill number. */
    .mesh { position: absolute; inset: 0 22px; background: radial-gradient(var(--rule) 1.2px, transparent 1.6px) 0 0 / 6px 6px; }
    .collar { position: absolute; top: 4px; left: 50%; width: 64px; transform: translateX(-50%); }
    .c-out { fill: var(--navy); } .c-mid { fill: var(--mustard); } .c-in { fill: var(--surface); }
    /* Up in the corner, clear of the title and the line under it, which it used to run behind. */
    .big-no { position: absolute; right: 22px; top: 2px; font: 400 72px/1 var(--display); color: transparent; -webkit-text-stroke: 3px var(--mustard); opacity: .45; }
    .big-no::before { content: attr(data-n); position: absolute; left: 4px; top: 4px; z-index: -1; -webkit-text-stroke: 3px var(--navy); opacity: .5; }
    :host-context(.card:hover) .big-no { transform: translateY(-4px) rotate(-2deg); }

    /* Back of the Card: the blacked-out name, faint stat rows and cardboard flecks. */
    .name-row { position: absolute; left: 10px; right: 10px; top: 10px; height: 30px; display: flex; align-items: center; gap: 10px; padding: 0 12px;
      background: var(--mustard); color: var(--mustard-ink); font: 700 var(--fs-xs)/1 var(--font); text-transform: uppercase; letter-spacing: .14em; border-radius: var(--radius-sm);
      box-shadow: inset 0 -3px 0 rgb(0 0 0 / .12); }
    .name-row i { position: relative; flex: 0 1 150px; height: 14px; background: var(--print-navy); overflow: hidden; }
    .name-row i::after { content: ""; position: absolute; inset: 0; background: linear-gradient(100deg, transparent 30%, rgb(255 255 255 / .35) 50%, transparent 70%); transform: translateX(-100%); }
    :host-context(.card:hover) .name-row i::after { transform: translateX(100%); transition: transform 700ms ease; }
    .stat-rows { position: absolute; left: 10px; right: 10px; top: 46px; bottom: 10px;
      background: repeating-linear-gradient(transparent 0 21px, var(--rule) 21px 22px), repeating-linear-gradient(90deg, transparent 0 56px, var(--rule) 56px 57px); }
    .flecks { position: absolute; inset: 0; opacity: .6;
      background: radial-gradient(var(--rule) 1px, transparent 1.4px) 0 0 / 9px 11px, radial-gradient(var(--rule) .8px, transparent 1.2px) 4px 6px / 13px 7px; }

    /* Team Photo: a sepia print of a blank team, two rows, a pennant and the glass's glare. A flash on hover. */
    .snap { position: absolute; left: 22px; top: 22px; width: calc(100% - 44px); height: 70px; box-shadow: 0 0 0 2px var(--tan); }
    .s-top { stop-color: var(--tan); } .s-bottom { stop-color: var(--miss-line); }
    .banner { fill: var(--red); opacity: .75; }
    .kid { fill: #8a7a52; } .kid.front { fill: #6f6243; }
    .glare { fill: rgb(255 255 255 / .16); }
    .flash { fill: #fff; opacity: 0; }

    /* Pass It On: a chain from one player to the other. */
    .chain { position: absolute; right: 18px; top: 14px; width: 140px; transform: rotate(-6deg); }
    .lnk { fill: none; stroke: var(--teal); stroke-width: 4; }
    .lnk.alt { stroke: var(--navy); }
    .end { fill: var(--teal); stroke: var(--navy); stroke-width: 2; }
    .end.far { fill: var(--gold); }
    .who { fill: none; stroke: var(--cream); stroke-width: 2; stroke-linecap: round; }

    /* Trophy Room: cups in a spotlight on a shelf, over a wooden base. */
    .spot { position: absolute; right: 0; top: 0; width: 170px; height: 150px; border-radius: 0 var(--radius-sm) 0 0;
      background: radial-gradient(ellipse 60% 70% at 62% 0, var(--glass), transparent 70%); }
    .case { position: absolute; right: 14px; top: 10px; width: 110px; }
    .case .shelf { fill: var(--gold); }
    .cup { fill: url(#kb-gold); stroke: #6b4a07; stroke-width: 1.3; }
    .cup .ear { fill: none; stroke: #b07c0c; stroke-width: 2.2; }
    .wood { position: absolute; left: 4px; right: 4px; bottom: 4px; height: 16px; border-radius: 0 0 var(--radius-sm) var(--radius-sm);
      background: repeating-linear-gradient(90deg, #8a5a2b 0 30px, #7a4e24 30px 34px, #946232 34px 70px); box-shadow: inset 0 3px 0 rgb(0 0 0 / .2); }

    /* Wrong Locker: vents, a number plate and a combination lock on the door. */
    .vents { position: absolute; right: 54px; top: 20px; display: grid; gap: 5px; }
    .vents i { display: block; width: 58px; height: 6px; border-radius: 3px; background: rgb(12 19 36 / .55); box-shadow: inset 0 2px 0 rgb(0 0 0 / .35), 0 1px 0 rgb(255 255 255 / .3); }
    .plate { position: absolute; right: 64px; top: 66px; padding: 1px 8px; background: linear-gradient(#f0c75a, #b8860b); color: #1b1300; border: 2px solid #1b1300; border-radius: 3px; font: 400 var(--fs-xs)/1.2 var(--display); }
    .dial { position: absolute; right: 10px; top: 42%; width: 32px; height: 32px; border-radius: 50%; border: 2px solid #1b1300;
      background: repeating-conic-gradient(#1b1300 0 2deg, transparent 2deg 30deg), radial-gradient(circle, #d9dde3 0 45%, #9aa1ab 70%); box-shadow: 1px 2px 0 rgb(0 0 0 / .3); }
    .dial i { position: absolute; inset: 9px; border-radius: 50%; background: radial-gradient(circle at 35% 35%, #fff, #6b717a); }
    .dial::after { content: ""; position: absolute; left: 50%; top: -6px; width: 0; height: 0; transform: translateX(-50%); border: 4px solid transparent; border-top-color: var(--red); }
    :host-context(.card:hover) .dial { transform: rotate(150deg); }

    /* Draft Class: the first pick's card, magnet and all. */
    .pick { position: absolute; right: 14px; top: 14px; display: grid; justify-items: center; padding: 8px 10px 6px; background: var(--print-cream); color: var(--print-navy);
      border-radius: 3px; transform: rotate(4deg); box-shadow: 2px 3px 0 rgb(0 0 0 / .4); font: 700 var(--fs-xs)/1 var(--font); text-transform: uppercase; letter-spacing: .1em; transform-origin: 50% 0; }
    .pick b { font: 400 var(--fs-3xl)/1 var(--display); color: var(--red); letter-spacing: 0; }
    .pick::before { content: ""; position: absolute; top: -6px; left: 50%; width: 12px; height: 12px; transform: translateX(-50%); border-radius: 50%;
      background: radial-gradient(circle at 35% 35%, #ff8a7a, #b92d22); box-shadow: 0 2px 0 rgb(0 0 0 / .35); }
    :host-context(.card:hover) .pick { transform: rotate(-3deg); }

    /* Born and Raised: a tile map with one state lit, and a pin that drops in on hover. */
    .map { position: absolute; right: 10px; top: 14px; width: 146px; opacity: .55; }
    .state { fill: none; stroke: var(--teal); stroke-width: 1; opacity: .7; }
    .state.home { fill: var(--teal); opacity: 1; }
    .map-pin { position: absolute; right: 22px; top: -6px; width: 64px; }
    .pin-shadow { fill: rgb(0 0 0 / .2); }
    .pin-body { fill: var(--red); stroke: var(--print-navy); stroke-width: 2; }
    .pin-dot { fill: var(--cream); }

    /* Who Had More: two bars side by side, the taller in red; it grows on hover. */
    .bars { position: absolute; right: 16px; top: 16px; height: 64px; display: flex; align-items: flex-end; gap: 6px; }
    .bars i { width: 18px; border: 2px solid var(--navy); border-radius: 3px 3px 0 0; transform-origin: 50% 100%; }
    .bars .more { height: 64px; background: var(--red); }
    .bars .less { height: 40px; background: var(--surface-2); }
    .bars b { align-self: center; font: 400 var(--fs-sm)/1 var(--display); color: var(--navy); }
    :host-context(.card:hover) .more { transform: scaleY(1.12); }
    /* Home Field: a ballpark from above, with a pennant that flies on hover. */
    .park { position: absolute; right: 10px; top: 10px; width: 112px; }
    .outfield { fill: rgb(47 107 58 / .28); stroke: rgb(47 107 58 / .6); stroke-width: 2; }
    .infield { fill: rgb(176 112 64 / .35); }
    .lines { fill: none; stroke: var(--cream); stroke-width: 2; }
    .base { fill: var(--cream); }
    .flag line { stroke: var(--navy); stroke-width: 2; }
    .flag path { fill: var(--red); transform-origin: 96px 14px; transition: transform var(--dur-base) var(--ease-spring); }
    :host-context(.card:hover) .flag path { transform: skewY(-12deg) scaleX(1.1); }

    /* Both Benches: a nine-square grid with team badges, over the slats of a bench. The grid tips on hover. */
    .nine { position: absolute; right: 14px; top: 12px; width: 76px; transform: rotate(3deg); }
    .tm { fill: var(--red); stroke: var(--print-navy); stroke-width: 1.2; } .tm.alt { fill: var(--navy); }
    .sq { fill: var(--surface-2); stroke: var(--navy); stroke-width: 1.2; } .sq.on { fill: var(--mustard); }
    .plank { position: absolute; left: 0; right: 0; bottom: 0; height: 18px; border-radius: 0 0 var(--radius-sm) var(--radius-sm); opacity: .8;
      background: repeating-linear-gradient(90deg, transparent 0 46px, rgb(0 0 0 / .25) 46px 48px), var(--board-wood); }
    :host-context(.card:hover) .nine { transform: rotate(-3deg) scale(1.05); }

    /* Numbers Don't Lie: a scoreboard with a marquee border and famous numbers. They roll by on hover. */
    .ticker { position: absolute; left: 12px; right: 12px; top: 12px; height: 40px; display: flex; align-items: center; overflow: hidden;
      background: #05080f; border-radius: var(--radius-sm); box-shadow: inset 0 0 0 2px rgb(224 165 38 / .4); outline: 3px dotted rgb(255 182 39 / .5); outline-offset: 2px; }
    .track { display: flex; gap: 24px; padding-left: 12px; flex: none; }
    .ticker b { font: 400 var(--fs-2xl)/1 var(--display); color: #ffb627; letter-spacing: .06em; text-shadow: 0 0 6px rgb(255 182 39 / .6);
      mask: repeating-linear-gradient(transparent 0 1px, #000 1px 3px); }

    @media (prefers-reduced-motion: no-preference) {
      .lnk { transition: stroke-width var(--dur-fast) ease; }
      :host-context(.card:hover) .lnk { animation: kb-link 900ms ease-in-out infinite; animation-delay: calc(var(--i) * 120ms); }
      :host-context(.card:hover) .flash { animation: kb-flash 600ms ease-out; }
      :host-context(.card:hover) .pin-drop { animation: kb-drop 600ms var(--ease-spring); }
      :host-context(.card:hover) .track { animation: kb-roll 9s linear infinite; }
      :host-context(.card:hover) .cup { animation: kb-gleam 1.2s ease-in-out; }
    }
    @keyframes kb-link { 50% { stroke-width: 6; } }
    @keyframes kb-flash { 0% { opacity: 0; } 15% { opacity: .85; } 100% { opacity: 0; } }
    @keyframes kb-drop { 0% { transform: translateY(-14px); } 60% { transform: translateY(2px); } 100% { transform: none; } }
    @keyframes kb-roll { to { transform: translateX(-50%); } }
    @keyframes kb-gleam { 50% { filter: brightness(1.25); } }
    @media (prefers-reduced-motion: reduce) { span, svg, i, b { transition: none; } }

    @media (max-width: 500px) {
      .patch { width: 64px; right: 12px; }
      .case { width: 84px; }
      .plate { display: none; }
      .dial { top: auto; bottom: 26px; right: 16px; }
      .chain { width: 100px; }
      .big-no { font-size: 64px; opacity: .35; }
      .map { width: 110px; }
      .park { width: 84px; }
      .nine { width: 60px; }
      .grade { right: 12px; top: 20px; font-size: var(--fs-xl); }
    }
  `,
})
export class CardObject {
  /** The game's slug, as in its address: "letter-jacket", "numbers-dont-lie". */
  readonly game = input.required<string>();
  /** A rough tile map of the lower 48, [column, row], behind Born and Raised's pin. */
  protected readonly states: [number, number][] = [
    [10, 0], [9, 1], [10, 1], [0, 2], [1, 2], [2, 2], [3, 2], [4, 2], [6, 2], [8, 2], [9, 2], [10, 2],
    [0, 3], [1, 3], [2, 3], [3, 3], [4, 3], [5, 3], [6, 3], [7, 3], [8, 3], [9, 3], [0, 4], [1, 4], [2, 4], [3, 4], [4, 4],
    [5, 4], [6, 4], [7, 4], [8, 4], [9, 4], [1, 5], [2, 5], [3, 5], [4, 5], [5, 5], [6, 5], [7, 5], [8, 5],
    [3, 6], [4, 6], [5, 6], [6, 6], [7, 6], [8, 6], [4, 7], [8, 7],
  ];
  protected readonly famous = ['755', '.406', '2,632', '100', '23', '56', '61*', '4,256'];
}
