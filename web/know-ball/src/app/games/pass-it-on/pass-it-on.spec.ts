import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GuessRecord } from '../../core/game-api';
import { GameStore } from '../../core/game-store';
import { gameState } from '../../core/testing';
import { PassFeedback, PassItOn, PassPayload, careerLabel, chainOf, passRows, seasonLabel, stopLabel } from './pass-it-on';

const guess = (name: string, correct = false, feedback: PassFeedback | null = null, playerId = name.length): GuessRecord<PassFeedback> =>
  ({ playerId, name, headshotUrl: null, correct, feedback });

const payload: PassPayload = {
  start: {
    playerId: 1, name: 'Bill Russell', headshotUrl: null, from: 1956, to: 1968,
    teams: [{ abbreviation: 'BOS', team: 'Boston Celtics', from: 1956, to: 1968 }],
  },
  end: {
    playerId: 9, name: 'Kevin Garnett', headshotUrl: null, from: 1995, to: 2015,
    teams: [{ abbreviation: 'MIN', team: 'Minnesota Timberwolves', from: 1995, to: 2006, logoUrl: 'https://logos/min.svg' }, { abbreviation: 'BOS', team: 'Boston Celtics', from: 2007, to: 2012 }],
  },
  maxLinks: 6,
};
const link = (name: string, n: number, abbreviation: string, season: number): GuessRecord<PassFeedback> =>
  ({ ...guess(name, false, { link: n, via: { abbreviation, team: `${abbreviation} Team`, season }, teams: [{ abbreviation, team: `${abbreviation} Team`, from: season, to: season + 3 }] }, 100 + n), miss: false });
const miss = (name: string, hint?: string): GuessRecord<PassFeedback> =>
  guess(name, false, { notTeammate: true, ...(hint ? { hint: { abbreviation: hint, team: 'Boston Celtics', season: 1965 } } : {}) }, 50 + name.length);
const answer = {
  par: 3,
  path: [
    { playerId: 1, name: 'Bill Russell', headshotUrl: null, via: null },
    { playerId: 2, name: 'Don Nelson', headshotUrl: null, via: { abbreviation: 'BOS', team: 'Boston Celtics', season: 1965 } },
    { playerId: 3, name: 'Kevin McHale', headshotUrl: null, via: { abbreviation: 'BOS', team: 'Boston Celtics', season: 1980 } },
    { playerId: 9, name: 'Kevin Garnett', headshotUrl: null, via: { abbreviation: 'MIN', team: 'Minnesota Timberwolves', season: 1995 } },
  ],
};

describe('Pass It On', () => {
  let fixture: ComponentFixture<PassItOn>;
  let http: HttpTestingController;
  let el: HTMLElement;

  async function open(overrides = {}) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    fixture = TestBed.createComponent(PassItOn);
    http = TestBed.inject(HttpTestingController);
    el = fixture.nativeElement;
    await fixture.whenStable();
    http.expectOne('/api/pass-it-on/daily').flush(gameState({ game: 'pass-it-on', maxGuesses: 3, payload, ...overrides }));
    await fixture.whenStable();
  }

  const text = (selector: string) => [...el.querySelectorAll(selector)].map((n) => n.textContent?.replace(/\s+/g, ' ').trim());
  const dots = () => [...el.querySelectorAll('.dots i')].map((i) => i.className);

  afterEach(() => http.verify());

  it('shows both ends with their careers and teams, and asks for a teammate of the start player', async () => {
    await open();

    expect(text('.end b')).toEqual(['Bill Russell', 'Kevin Garnett']);
    expect(text('.end small')).toEqual(['1956–69', '1995–16']);
    expect(text('.end:last-of-type .teams li')).toEqual(['MIN 1995–07', 'BOS 2007–13']);
    expect(el.querySelector('.count')?.textContent).toBe('0 of 6 links used');
    expect(text('.chain .link:not(.next) b')).toEqual(['Bill Russell']);
    expect(el.querySelector('input')?.getAttribute('placeholder')).toBe('Teammate of Bill Russell');
    expect(dots()).toEqual(['', '', '']);
  });

  it('grows the chain with each link for free, and a miss shows a team to try', async () => {
    await open({ guesses: [link('Don Nelson', 1, 'BOS', 1965), miss('Magic Johnson', 'BOS')] });

    expect(text('.chain .link:not(.next) b')).toEqual(['Bill Russell', 'Don Nelson']);
    expect(text('.chain .via')).toEqual(['1965–66 BOS', '?']);
    expect(el.querySelector('.count')?.textContent).toBe('1 of 6 links used');
    expect(el.querySelector('.note')?.textContent).toContain('Magic Johnson never played with Don Nelson · miss');
    expect(el.querySelector('.hint')?.textContent).toBe('Try the 1965–66 Boston Celtics.');
    expect(dots()).toEqual(['miss', '', '']);
    expect(el.querySelector('input')?.getAttribute('placeholder')).toBe('Teammate of Don Nelson');
  });

  it('says a miss and its team to try beside the guess box, where a phone can see it', async () => {
    await open({ guesses: [link('Don Nelson', 1, 'BOS', 1965)] });
    const store = fixture.debugElement.injector.get(GameStore);

    store.guess(9);
    http.expectOne('/api/pass-it-on/7/guess').flush(
      gameState({ game: 'pass-it-on', maxGuesses: 3, payload, guesses: [link('Don Nelson', 1, 'BOS', 1965), miss('Magic Johnson', 'BOS')] }),
    );
    await fixture.whenStable();

    expect(el.querySelector('.kb-toast')?.textContent).toBe('Not Magic Johnson. Try the 1965–66 Boston Celtics.');

    const second = miss('Larry Bird', 'BOS');
    second.feedback!.initials = 'J. H.';
    store.guess(10);
    http.expectOne('/api/pass-it-on/7/guess').flush(
      gameState({ game: 'pass-it-on', maxGuesses: 3, payload, guesses: [link('Don Nelson', 1, 'BOS', 1965), miss('Magic Johnson', 'BOS'), second] }),
    );
    await fixture.whenStable();

    expect(el.querySelector('.kb-toast')?.textContent).toBe('Not Larry Bird. Try J. H. on the 1965–66 Boston Celtics.');
  });

  it('names the teammate initials in the hint from the second miss on', async () => {
    const second = miss('Larry Bird', 'BOS');
    second.feedback!.initials = 'J. H.';
    await open({ guesses: [miss('Magic Johnson', 'BOS'), second] });

    expect(el.querySelector('.hint')?.textContent).toBe('Try J. H. on the 1965–66 Boston Celtics.');
    expect(dots()).toEqual(['miss', 'miss', '']);
  });

  it('shows team logos beside the abbreviations, and the abbreviation alone when a logo is missing or breaks', async () => {
    const withLogo = link('Don Nelson', 1, 'BOS', 1965);
    withLogo.feedback!.via!.logoUrl = 'https://logos/bos.svg';
    await open({ guesses: [withLogo, guess('Magic Johnson', false, { notTeammate: true, hint: { abbreviation: 'BOS', team: 'Boston Celtics', season: 1965, logoUrl: 'https://logos/bos.svg' } }, 60)] });

    const logos = () => [...el.querySelectorAll<HTMLImageElement>('img.logo')].map((i) => i.getAttribute('src'));
    expect(logos()).toEqual(['https://logos/min.svg', 'https://logos/bos.svg', 'https://logos/bos.svg']);
    expect(text('.end:last-of-type .teams li')).toEqual(['MIN 1995–07', 'BOS 2007–13']);
    expect(text('.chain .via')[0]).toBe('1965–66 BOS');
    expect(el.querySelector('.hint')?.textContent).toBe('Try the 1965–66 Boston Celtics.');

    el.querySelector('.via img.logo')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(logos()).toEqual(['https://logos/min.svg']);
  });

  it('says when a name cost nothing', async () => {
    await open({ guesses: [{ ...guess('Bill Russell', false, { inChain: true }, 1), miss: false }] });

    expect(el.querySelector('.note')?.textContent).toContain('Bill Russell is already in your chain · no miss');
    expect(dots()).toEqual(['', '', '']);
  });

  it('reveals par and the shortest chain after a win', async () => {
    const guesses = [link('Don Nelson', 1, 'BOS', 1965), link('Kevin McHale', 2, 'BOS', 1980), link('Robert Parish', 3, 'BOS', 1990),
      guess('Kevin Garnett', true, { via: { abbreviation: 'MIN', team: 'Minnesota Timberwolves', season: 1994 } }, 9)];
    await open({ status: 'won', guesses, answer });

    expect(el.querySelector('.kb-result-who .kb-label')?.textContent).toBe('Linked in 4 · par 3');
    expect(el.querySelector('.kb-result-who strong')?.textContent).toBe('Bill Russell to Kevin Garnett');
    expect(el.querySelector('.par .kb-label')?.textContent).toBe('Shortest chain · par 3');
    expect(text('.par li > span:not(.via)')).toEqual(['Bill Russell', 'Don Nelson', 'Kevin McHale', 'Kevin Garnett']);
    expect(el.querySelector('.link.done b')?.textContent).toBe('Kevin Garnett');
    expect(el.querySelector('input')).toBeNull();
  });

  it('tells a loss by links apart from one by misses', async () => {
    const six = [1, 2, 3, 4, 5, 6].map((n) => link(`Player ${n}`, n, 'BOS', 1960 + n));
    await open({ status: 'lost', guesses: six, answer });
    expect(el.querySelector('.kb-result-who .kb-label')?.textContent).toBe('Out of links');
  });

  it('works out the chain, labels and share rows', () => {
    const guesses = [link('Don Nelson', 1, 'BOS', 1965), miss('Magic Johnson'), { ...guess('Bill Russell', false, { inChain: true }, 1), miss: false }];
    expect(chainOf(payload, guesses).map((l) => l.name)).toEqual(['Bill Russell', 'Don Nelson']);
    expect(passRows(guesses, null, false)).toEqual(['● ○ ◐']);
    expect(passRows([...guesses, guess('Kevin Garnett', true, {}, 9)], 3, true)).toEqual(['● ○ ◐ ●', '2 links · par 3']);
    expect([seasonLabel(1999, 'nba'), seasonLabel(2019, 'nfl')]).toEqual(['1999–00', '2019']);
    expect(stopLabel({ abbreviation: 'LAL', team: 'Los Angeles Lakers', from: 2018, to: null }, 'nba')).toBe('LAL 2018–now');
    expect(stopLabel({ abbreviation: 'PHI', team: 'Philadelphia 76ers', from: 2026 }, 'nba')).toBe('PHI 2026–now');
    expect(stopLabel({ abbreviation: 'NE', team: 'New England Patriots', from: 2000, to: 2019 }, 'nfl')).toBe('NE 2000–19');
    expect(stopLabel({ abbreviation: 'SEA', team: 'Seattle SuperSonics', from: 2007, to: 2007 }, 'nba')).toBe('SEA 2007–08');
    expect(careerLabel({ ...payload.start, from: 2001, to: 2019 }, 'nfl')).toBe('2001–19');
  });
});
