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
        <svg class="patch" viewBox="0 0 80 88"><path d="M6 4h68v62L40 84 6 66z" class="p-felt" /><path d="M11 9h58v54L40 78 11 63z" class="p-stitch" /><text x="40" y="58" class="p-letter">L</text></svg>
      }
      @case ('scouting-report') { <span class="clip"></span> }
      @case ('career-path') { <span class="big-no">23</span> }
      @case ('back-of-the-card') { <span class="name-row">Name <i></i></span><span class="stat-rows"></span> }
      @case ('team-photo') {
        <svg class="snap" viewBox="0 0 240 70" preserveAspectRatio="xMidYMid slice">
          <rect width="240" height="70" class="photo" />
          @for (j of [0, 1, 2, 3, 4, 5, 6]; track j) {
            <g [attr.transform]="'translate(' + (30 + j * 30) + ' 14)'" class="kid"><circle cx="0" cy="8" r="7" /><path d="M-13 56v-24c0-8 6-13 13-13s13 5 13 13v24z" /></g>
          }
        </svg>
      }
      @case ('pass-it-on') {
        <svg class="chain" viewBox="0 0 112 40">
          <circle cx="12" cy="20" r="10" class="end" />
          @for (j of [0, 1, 2, 3]; track j) { <rect [attr.x]="20 + j * 18" y="13" width="26" height="14" rx="7" class="lnk" [class.alt]="j % 2" /> }
          <circle cx="100" cy="20" r="10" class="end far" />
        </svg>
      }
      @case ('trophy-room') {
        <svg class="case" viewBox="0 0 96 62">
          <rect x="0" y="54" width="96" height="8" rx="2" class="shelf" />
          @for (j of [0, 1, 2]; track j) {
            <g [attr.transform]="'translate(' + (18 + j * 30) + ' ' + (j === 1 ? 6 : 14) + ')'" class="cup"><path d="M-9 0h18v9a9 9 0 0 1-18 0z" /><path d="M-2 18h4v8h-4zM-7 26h14v8h-14z" /></g>
          }
        </svg>
        <span class="wood"></span>
      }
      @case ('wrong-locker') { <span class="vents"><i></i><i></i><i></i><i></i></span><span class="plate">13</span><span class="latch"></span> }
      @case ('draft-class') { <span class="pick">Pick 1</span> }
      @case ('born-and-raised') {
        <svg class="map-pin" viewBox="0 0 70 70"><circle cx="35" cy="62" r="7" class="pin-shadow" /><path d="M35 60S20 40 20 28a15 15 0 0 1 30 0c0 12-15 32-15 32z" class="pin-body" /><circle cx="35" cy="28" r="5.5" class="pin-dot" /></svg>
      }
      @case ('numbers-dont-lie') { <span class="ticker"><b>755</b><b>.406</b><b>2,632</b><b>100</b><b>23</b></span> }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { position: absolute; inset: 0; z-index: -1; pointer-events: none; }
    svg { display: block; }
    text { font-family: var(--display); text-anchor: middle; }
    .patch { position: absolute; right: 16px; top: 14px; width: 80px; transform: rotate(4deg); filter: drop-shadow(2px 3px 0 rgb(0 0 0 / .25)); }
    .p-felt { fill: var(--cream); stroke: var(--navy); stroke-width: 2; }
    .p-stitch { fill: var(--mustard); stroke: var(--navy); stroke-width: 1.5; stroke-dasharray: 3 2.5; }
    .p-letter { font-size: 52px; fill: var(--navy); }
    .clip { position: absolute; top: -18px; left: 50%; width: 92px; height: 34px; transform: translateX(-50%);
      background: linear-gradient(#c9ccd2, #8d939c); border: 2px solid var(--print-navy); border-radius: 8px 8px 14px 14px; box-shadow: 0 3px 0 rgb(0 0 0 / .2); }
    .clip::before { content: ""; position: absolute; top: 6px; left: 50%; width: 26px; height: 8px; transform: translateX(-50%); border-radius: var(--radius-sm); background: var(--print-navy); }
    .big-no { position: absolute; right: 30px; top: 6px; font: 400 96px/1 var(--display); color: transparent; -webkit-text-stroke: 3px var(--mustard); opacity: .4; }
    .name-row { position: absolute; left: 10px; right: 10px; top: 10px; height: 30px; display: flex; align-items: center; gap: 10px; padding: 0 12px;
      background: var(--mustard); color: var(--mustard-ink); font: 700 var(--fs-2xs)/1 var(--font); text-transform: uppercase; letter-spacing: .14em; border-radius: var(--radius-sm); }
    .name-row i { flex: 0 1 140px; height: 13px; background: var(--print-navy); }
    .stat-rows { position: absolute; left: 10px; right: 10px; top: 46px; bottom: 10px;
      background: repeating-linear-gradient(transparent 0 21px, var(--rule) 21px 22px), repeating-linear-gradient(90deg, transparent 0 56px, var(--rule) 56px 57px); }
    .snap { position: absolute; left: 22px; top: 22px; width: calc(100% - 44px); height: 70px; }
    .snap .photo { fill: var(--tan); }
    .snap .kid { fill: #8a7a52; }
    .chain { position: absolute; right: 14px; top: 16px; width: 112px; transform: rotate(-8deg); }
    .lnk { fill: none; stroke: var(--teal); stroke-width: 3.5; }
    .lnk.alt { stroke: var(--navy); }
    .end { fill: var(--teal); stroke: var(--navy); stroke-width: 2; }
    .end.far { fill: var(--gold); }
    .case { position: absolute; right: 16px; top: 14px; width: 104px; }
    .case .shelf { fill: var(--gold); }
    .case .cup { fill: var(--mustard); stroke: var(--navy); stroke-width: 1.5; }
    .wood { position: absolute; left: 4px; right: 4px; bottom: 4px; height: 16px; border-radius: 0 0 var(--radius-sm) var(--radius-sm);
      background: repeating-linear-gradient(90deg, #8a5a2b 0 30px, #7a4e24 30px 34px, #946232 34px 70px); box-shadow: inset 0 3px 0 rgb(0 0 0 / .2); }
    .vents { position: absolute; right: 54px; top: 20px; display: grid; gap: 5px; }
    .vents i { display: block; width: 58px; height: 6px; border-radius: 3px; background: rgb(12 19 36 / .55); }
    .plate { position: absolute; right: 64px; top: 66px; padding: 1px 8px; background: var(--gold); color: #1b1300; border: 2px solid #1b1300; border-radius: 3px; font: 400 var(--fs-xs)/1.2 var(--display); }
    .latch { position: absolute; right: 16px; top: 40%; width: 10px; height: 54px; border-radius: 5px; background: #1b1300; box-shadow: inset 2px 0 0 rgb(255 255 255 / .25); }
    .pick { position: absolute; right: 14px; top: 16px; padding: 6px 10px; background: var(--mustard); color: #1b1300; border-radius: 3px; transform: rotate(3deg);
      font: 400 var(--fs-sm)/1 var(--display); box-shadow: 2px 2px 0 rgb(0 0 0 / .35); }
    .map-pin { position: absolute; right: 16px; top: 4px; width: 70px; }
    .pin-shadow { fill: rgb(0 0 0 / .18); }
    .pin-body { fill: var(--red); stroke: var(--print-navy); stroke-width: 2; }
    .pin-dot { fill: var(--cream); }
    .ticker { position: absolute; left: 12px; right: 12px; top: 12px; height: 40px; display: flex; gap: 22px; align-items: center; overflow: hidden; padding: 0 12px;
      background: #05080f; border-radius: var(--radius-sm); box-shadow: inset 0 0 0 2px rgb(224 165 38 / .4); }
    .ticker b { font: 400 var(--fs-2xl)/1 var(--display); color: #ffb627; letter-spacing: .06em; text-shadow: 0 0 6px rgb(255 182 39 / .6);
      mask: repeating-linear-gradient(transparent 0 1px, #000 1px 3px); }
    @media (max-width: 500px) {
      .patch { width: 62px; right: 12px; }
      .case { width: 80px; }
      .plate { display: none; }
      .chain { width: 84px; }
      .big-no { font-size: 80px; opacity: .3; }
    }
  `,
})
export class CardObject {
  /** The game's slug, as in its address: "letter-jacket", "numbers-dont-lie". */
  readonly game = input.required<string>();
}
