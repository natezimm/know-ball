import { Component, computed, inject, input, signal, ChangeDetectionStrategy } from '@angular/core';
import { untilNow } from '../../core/career-years';
import { GameState, GuessRecord, League, isMiss } from '../../core/game-api';
import { GameStore } from '../../core/game-store';
import { noticeOnMiss } from '../../core/miss-notice';
import { loadFromRoute } from '../../core/puzzle-route';
import { Avatar } from '../../shared/avatar/avatar';
import { GameShell } from '../../shared/game-shell/game-shell';

/** A spell at one team. `to` is null while the player is still there. Years are season start years. */
export interface PassStop {
  abbreviation: string;
  team: string;
  from: number;
  /** Null, or left out, while the player is still there. */
  to?: number | null;
  /** Left out for teams that no longer exist; they show their abbreviation alone. */
  logoUrl?: string | null;
}

/** A player at one end of the chain. */
export interface PassPlayer {
  playerId: number;
  name: string;
  headshotUrl: string | null;
  from: number | null;
  to: number | null;
  teams: PassStop[];
}

/** The team-season two players shared. */
export interface PassVia {
  abbreviation: string;
  team: string;
  season: number;
  logoUrl?: string | null;
}

export interface PassPayload {
  start: PassPlayer;
  end: PassPlayer;
  maxLinks: number;
}

/**
 * A name that linked carries the team-season that joined it and the player's teams; `link` counts the names so far,
 * and is absent on the end player, whose guess is the correct one. A miss may carry a hint: a team the last player in
 * the chain was on with someone a link nearer the end, and from the second miss on that someone's `initials`. `again`
 * and `inChain` are names that cost nothing.
 */
export interface PassFeedback {
  link?: number;
  via?: PassVia;
  teams?: PassStop[];
  notTeammate?: true;
  hint?: PassVia;
  initials?: string;
  again?: true;
  inChain?: true;
}

/** Sent once the game is over: the fewest links and one chain that long, the start player first. */
export interface PassAnswer {
  par: number;
  path: { playerId: number; name: string; headshotUrl: string | null; via: PassVia | null }[];
}

/** One player in the chain on screen: the start player, then each name that linked. */
export interface ChainLink {
  playerId: number;
  name: string;
  headshotUrl: string | null;
  via: PassVia | null;
  teams: PassStop[];
}

type PassState = GameState<PassPayload, null, PassFeedback, PassAnswer>;

/** Whether a guess joined the chain: the end player, or a teammate on the way. */
export function linked(guess: GuessRecord<PassFeedback>): boolean {
  return guess.correct || typeof guess.feedback?.link === 'number';
}

/** The chain so far, from the start player to the last name that linked (the end player once it is won). */
export function chainOf(payload: PassPayload, guesses: GuessRecord<PassFeedback>[]): ChainLink[] {
  const { start } = payload;
  return [
    { playerId: start.playerId, name: start.name, headshotUrl: start.headshotUrl, via: null, teams: start.teams },
    ...guesses.filter(linked).map((g) => ({
      playerId: g.playerId, name: g.name, headshotUrl: g.headshotUrl, via: g.feedback?.via ?? null, teams: g.feedback?.teams ?? [],
    })),
  ];
}

/** NBA and NHL seasons span two years: 2015 → "2015–16". An NFL or MLB season is its year. */
export function seasonLabel(season: number, league: League): string {
  return league === 'nfl' || league === 'mlb' ? String(season) : `${season}–${String((season + 1) % 100).padStart(2, '0')}`;
}

/** "2015–16 GSW", the season first so the team reads as that year's. */
export function viaLabel(via: PassVia, league: League): string {
  return `${seasonLabel(via.season, league)} ${via.abbreviation}`;
}

/** A spell as the years it covers: "CLE 2003–10", "LAL 2018–now". A one-season spell shows its season. */
export function stopLabel(stop: PassStop, league: League): string {
  if (stop.to == null) return `${stop.abbreviation} ${untilNow(stop.from)}`;
  if (stop.to === stop.from) return `${stop.abbreviation} ${seasonLabel(stop.from, league)}`;
  const last = league === 'nfl' || league === 'mlb' ? stop.to : stop.to + 1;
  return `${stop.abbreviation} ${stop.from}–${String(last).slice(-2)}`;
}

/** A career's span: "1956–69" (an NBA career ending in 1968–69), "2001–19" for an NFL one. */
export function careerLabel(player: PassPlayer, league: League): string {
  if (player.from == null || player.to == null) return '';
  const last = league === 'nfl' || league === 'mlb' ? player.to : player.to + 1;
  return player.from === last ? String(last) : `${player.from}–${String(last).slice(-2)}`;
}

/**
 * Share text in Know Ball's own marks: one mark per name, filled for a link, empty for a miss, half for a name that
 * cost nothing; then the links against par.
 */
export function passRows(guesses: GuessRecord<PassFeedback>[], par: number | null, won: boolean): string[] {
  const marks = guesses.map((g) => (linked(g) ? '●' : isMiss(g) ? '○' : '◐')).join(' ');
  const links = guesses.filter(linked).length;
  const tally = won && par !== null ? `${links} ${links === 1 ? 'link' : 'links'} · par ${par}` : par !== null ? `par ${par}` : '';
  return [marks, tally].filter(Boolean);
}

/**
 * Pass It On: two players from different eras. Get from the first to the second by naming teammates, one link at a
 * time; each name must have shared a team-season with the last one. Six links at most, and three names that do not
 * link lose. Par is the shortest chain, shown at the end.
 */
@Component({
  selector: 'app-pass-it-on',
  imports: [Avatar, GameShell],
  providers: [GameStore],
  template: `
    <app-game-shell
      name="Pass It On" trim="var(--teal)" limitsMisses includeInactive practice giveUp [leagues]="['nba', 'nfl', 'mlb', 'nhl']"
      [shareRows]="rows()" [resultName]="pairName()" [resultImage]="state()?.payload?.end?.headshotUrl ?? null" [resultImageName]="state()?.payload?.end?.name ?? ''"
      [prompt]="prompt()" [verdictText]="verdict()"
    >
      <ng-template #help><div>
        <p>Two players from different eras. Get from the first to the second by naming teammates, one link at a time.</p>
        <p>
          Each name must have played on the same team in the same season as the last player in your chain. The chain
          shows who you passed to, the season that joins them and their teams, so you can plan the next link.
        </p>
        <p>
          Name the end player to finish. You have {{ state()?.payload?.maxLinks ?? 6 }} links, the end player's
          included. A name that never played with the last player is a miss and shows you a team worth trying. Three
          misses ends the game.
        </p>
        <p>Par is the fewest links that join the two. It is revealed at the end, with one chain that makes it.</p>
        <p>Stuck? Show answer ends the round as a loss and shows a chain that works.</p>
      </div></ng-template>

      @if (state(); as s) {
        <section class="ends" aria-label="Start and end players">
          @for (end of [s.payload.start, s.payload.end]; track end.playerId; let last = $last) {
            <article class="end" [class.goal]="last" [class.reached]="last && s.status === 'won'">
              <span class="kb-label">{{ last ? 'End' : 'Start' }}</span>
              <app-avatar [src]="end.headshotUrl" [name]="end.name" />
              <b>{{ end.name }}</b>
              <small>{{ career(end) }}</small>
              <ul class="teams" [attr.aria-label]="end.name + ' played for'">
                @for (t of end.teams; track $index) {
                  <li [title]="t.team">@if (showLogo(t)) { <img class="logo" [src]="t.logoUrl" alt="" (error)="logoFailed(t)" /> }{{ stop(t) }}</li>
                }
              </ul>
            </article>
            @if (!last) {
              <span class="arrow" aria-hidden="true"><i></i><i></i><i></i></span>
            }
          }
        </section>

        <p class="count">{{ links() }} of {{ s.payload.maxLinks }} links used</p>

        <ol class="chain" aria-label="Your chain">
          @for (link of chain(); track link.playerId; let first = $first; let last = $last) {
            <li class="link" [class.start]="first" [class.current]="last && s.status === 'playing'" [class.done]="last && s.status === 'won'">
              @if (link.via; as via) {
                <span class="via" [title]="via.team">@if (showLogo(via)) { <img class="logo" [src]="via.logoUrl" alt="" (error)="logoFailed(via)" /> }{{ via_(via) }}</span>
              }
              <div class="who">
                <app-avatar [src]="link.headshotUrl" [name]="link.name" />
                <div>
                  <b>{{ link.name }}</b>
                  <!-- The start player's teams are on its card above. -->
                  @if (!first) {
                    <ul class="teams">
                      @for (t of link.teams; track $index) {
                        <li [title]="t.team">@if (showLogo(t)) { <img class="logo" [src]="t.logoUrl" alt="" (error)="logoFailed(t)" /> }{{ stop(t) }}</li>
                      }
                    </ul>
                  }
                </div>
              </div>
            </li>
          }
          @if (s.status === 'playing') {
            <li class="link next" aria-hidden="true">
              <span class="via">?</span>
              <div class="who"><span class="blank"></span><span>Teammate of {{ current()?.name }}</span></div>
            </li>
          }
        </ol>

        @if (latest(); as g) {
          @if (!linked(g) && s.status === 'playing') {
            <p class="note" [class.free]="!isMiss(g)" role="status">
              @if (g.feedback?.inChain) {
                <b>{{ g.name }}</b> is already in your chain · no miss
              } @else if (g.feedback?.again) {
                You tried <b>{{ g.name }}</b> already · no miss
              } @else {
                <b>{{ g.name }}</b> never played with {{ current()?.name }} · miss
                @if (g.feedback?.hint; as hint) {
                  <span class="hint">@if (showLogo(hint)) { <img class="logo" [src]="hint.logoUrl" alt="" (error)="logoFailed(hint)" /> }@if (g.feedback?.initials; as initials) {Try {{ initials }} on the {{ seasonOf(hint.season) }} {{ hint.team }}.} @else {Try the {{ seasonOf(hint.season) }} {{ hint.team }}.}</span>
                }
              }
            </p>
          }
        }

        @if (misses().length) {
          <ol class="misses" aria-label="Misses, newest first">
            @for (g of misses(); track $index) {
              <li><app-avatar [src]="g.headshotUrl" [name]="g.name" /><s>{{ g.name }}</s></li>
            }
          </ol>
        }

        @if (s.answer; as a) {
          <section class="par" aria-label="The shortest chain">
            <span class="kb-label">Shortest chain · par {{ a.par }}</span>
            <ol>
              @for (step of a.path; track step.playerId) {
                <li>
                  @if (step.via; as via) {
                    <span class="via" [title]="via.team">@if (showLogo(via)) { <img class="logo" [src]="via.logoUrl" alt="" (error)="logoFailed(via)" /> }{{ via_(via) }}</span>
                  }
                  <app-avatar [src]="step.headshotUrl" [name]="step.name" /><span>{{ step.name }}</span>
                </li>
              }
            </ol>
          </section>
        }
      }
    </app-game-shell>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: `
    /* The two ends as cards on the table, a dotted pass between them. */
    .ends { display: grid; grid-template-columns: minmax(0, 1fr) 34px minmax(0, 1fr); align-items: center; gap: 4px; }
    .end {
      display: grid; grid-template-columns: minmax(0, 1fr); justify-items: center; gap: 3px; min-width: 0; padding: 10px 8px; text-align: center;
      border: 3px solid var(--teal); border-radius: var(--radius-md); background: var(--surface);
      box-shadow: inset 0 0 0 2px var(--cream), inset 0 0 0 4px var(--navy);
    }
    .end.goal { border-color: var(--mustard); }
    .end.reached { background: var(--surface-2); }
    .end app-avatar { --size: 60px; }
    .end b { font: 400 var(--fs-sm)/1.15 var(--display); overflow-wrap: anywhere; }
    .end small { color: var(--muted); font-size: var(--fs-xs); font-weight: 700; }
    .end .kb-label { color: var(--muted); }
    .arrow { display: flex; justify-content: center; gap: 4px; }
    .arrow i { width: 6px; height: 6px; border-radius: 50%; background: var(--navy); }
    .arrow i:nth-child(2) { background: var(--mustard); }

    .teams { list-style: none; margin: 2px 0 0; padding: 0; display: flex; flex-wrap: wrap; gap: 3px; justify-content: center; }
    .teams li {
      display: inline-flex; align-items: center; gap: 3px;
      padding: 0 5px; border-radius: var(--radius-sm); background: var(--surface-2); color: var(--navy);
      font-size: var(--fs-xs); font-weight: 700; white-space: nowrap;
    }
    /* Logos sit beside the abbreviation, never in place of it, so a broken or missing one changes nothing else. */
    .logo { width: 16px; height: 16px; padding: calc(1px * var(--logo-pad)); border-radius: var(--radius-sm); object-fit: contain; flex: none; background: var(--logo-ground); }
    .teams .logo { width: 14px; height: 14px; }

    .count { margin: 0; text-align: center; font-weight: 700; color: var(--muted); }

    /* The chain runs down the page like a play drawn on a whiteboard: a dashed line, a pill for each pass. */
    .chain { list-style: none; margin: 0; padding: 0 0 0 18px; display: grid; gap: 4px; border-left: 3px dashed var(--teal); margin-left: 12px; }
    .link { position: relative; display: grid; gap: 4px; }
    .link::before {
      content: ''; position: absolute; left: -27px; top: 18px; width: 13px; height: 13px; border-radius: 50%;
      background: var(--teal); border: 2px solid var(--cream);
    }
    .link.start::before { background: var(--navy); }
    .link.done::before { background: var(--mustard); }
    .link.next::before { background: var(--surface); border-color: var(--teal); }
    .who {
      display: flex; align-items: center; gap: 10px; min-width: 0; padding: 6px 10px; border-radius: var(--radius-md);
      background: var(--surface); border: 2px solid var(--tan);
    }
    .who > div { display: grid; min-width: 0; }
    .who b { overflow-wrap: anywhere; }
    .who .teams { justify-content: flex-start; }
    .who app-avatar { --size: 40px; }
    .current .who { border-color: var(--teal); box-shadow: 0 0 0 2px var(--teal); }
    .done .who { border-color: var(--mustard); background: var(--surface-2); }
    .next .who { border-style: dashed; color: var(--muted); font-weight: 700; background: transparent; }
    .blank { width: 40px; height: 40px; border-radius: 50%; border: 2px dashed var(--teal); flex: none; }
    .via {
      justify-self: start; display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: var(--radius-pill); background: var(--teal); color: var(--cream);
      font-size: var(--fs-xs); font-weight: 700; letter-spacing: .03em;
    }

    .note { text-wrap: pretty; margin: 0; padding: 7px 10px; border-radius: var(--radius-md); background: var(--surface); border-left: 4px solid var(--red); }
    .note.free { border-left-color: var(--teal); }
    .hint { display: flex; align-items: center; gap: 5px; margin-top: 2px; font-weight: 700; color: var(--teal); }
    .via .logo, .hint .logo { padding: 1px; border-radius: 50%; background: var(--print-cream); }

    .misses { list-style: none; margin: 0; padding: 0; display: grid; }
    .misses li { display: flex; align-items: center; gap: 8px; padding: 5px 2px; border-bottom: 1px dashed var(--miss-line); }
    .misses app-avatar { --size: 26px; }
    .misses s { flex: 1; min-width: 0; font-weight: 700; text-decoration-color: var(--bad); text-decoration-thickness: 2px; overflow-wrap: anywhere; }

    .par { display: grid; gap: 6px; padding: 10px 12px; border: 2px dashed var(--navy); border-radius: var(--radius-md); }
    .par ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .par li { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-weight: 700; }
    .par li .via { order: 3; }
    .par app-avatar { --size: 28px; }

    @media (max-width: 360px) {
      .ends { grid-template-columns: minmax(0, 1fr) 20px minmax(0, 1fr); }
      .arrow { flex-direction: column; align-items: center; }
      .end { padding-inline: 5px; }
      .end app-avatar { --size: 48px; }
      .end .teams li { gap: 2px; padding: 0 3px; letter-spacing: -.01em; }
    }
  `,
})
export class PassItOn {
  /** From the address: a past or practice puzzle's id; absent for today's. */
  readonly puzzleId = input<string>();
  /** From the route's data: "nfl", "mlb" or "nhl" on those editions' addresses. */
  readonly league = input<League>();

  private readonly store = inject(GameStore);

  protected readonly isMiss = isMiss;
  protected readonly linked = linked;
  protected readonly state = computed(() => this.store.state() as PassState | null);
  protected readonly chain = computed(() => {
    const s = this.state();
    return s ? chainOf(s.payload, s.guesses) : [];
  });
  protected readonly current = computed(() => this.chain().at(-1) ?? null);
  protected readonly links = computed(() => (this.state()?.guesses ?? []).filter(linked).length);
  protected readonly latest = computed(() => this.state()?.guesses.at(-1) ?? null);
  protected readonly misses = computed(() => (this.state()?.guesses ?? []).filter(isMiss).reverse());
  protected readonly pairName = computed(() => {
    const p = this.state()?.payload;
    return p ? `${p.start.name} to ${p.end.name}` : '';
  });
  protected readonly prompt = computed(() => {
    const s = this.state();
    const current = this.current();
    if (!s || !current) return '';
    return `Teammate of ${current.name}`;
  });
  /** "Linked in 4 · par 3" for a win; why it ended for a loss. */
  protected readonly verdict = computed(() => {
    const s = this.state();
    if (!s || s.status === 'playing') return '';
    if (s.status === 'won') {
      const par = s.answer?.par;
      return `Linked in ${this.links()}${par ? ` · par ${par}` : ''}`;
    }
    return s.guesses.filter(isMiss).length >= s.maxGuesses ? 'Out of misses' : 'Out of links';
  });
  protected readonly rows = computed(() => {
    const s = this.state();
    return s ? passRows(s.guesses, s.answer?.par ?? null, s.status === 'won') : [];
  });

  constructor() {
    loadFromRoute(this.store, 'pass-it-on', this.puzzleId, this.league);
    // On a phone the note under the chain is below the fold, so the miss and its hint are also said by the guess box.
    noticeOnMiss(this.store, this.state, (now) => {
      const feedback = now.guesses.at(-1)?.feedback as PassFeedback | null;
      const hint = feedback?.hint;
      if (!hint) return null;
      const where = `the ${this.seasonOf(hint.season)} ${hint.team}`;
      return feedback?.initials ? `Try ${feedback.initials} on ${where}.` : `Try ${where}.`;
    });
  }

  /** Logos that failed to load show the abbreviation alone. */
  private readonly brokenLogos = signal<ReadonlySet<string>>(new Set());

  protected showLogo(t: { logoUrl?: string | null }): boolean {
    return !!t.logoUrl && !this.brokenLogos().has(t.logoUrl);
  }

  protected logoFailed(t: { logoUrl?: string | null }): void {
    if (t.logoUrl) this.brokenLogos.update((set) => new Set(set).add(t.logoUrl!));
  }

  protected stop(t: PassStop): string {
    return stopLabel(t, this.store.league());
  }

  protected career(p: PassPlayer): string {
    return careerLabel(p, this.store.league());
  }

  protected via_(v: PassVia): string {
    return viaLabel(v, this.store.league());
  }

  protected seasonOf(season: number): string {
    return seasonLabel(season, this.store.league());
  }
}
