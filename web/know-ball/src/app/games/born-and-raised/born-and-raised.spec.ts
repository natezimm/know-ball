import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GuessRecord } from '../../core/game-api';
import { gameState } from '../../core/testing';
import { BornAndRaised, BornFeedback, BornPayload, NA_MAP, bornRounds, mapFor, missArrow, pinPoint, placeName, playerFacts, shareMarks } from './born-and-raised';
import { NA_PLACES } from './na-map';
import { mapPoint, naMapPoint } from './projection';
import { US_STATES } from './us-map';

const player = (playerId: number, name: string) => ({ playerId, name, headshotUrl: null, position: 'G', fromYear: 2004, toYear: 2026, college: null });
const payload: BornPayload = {
  players: [player(1, 'LeBron James'), player(2, 'Kevin Durant'), player(3, 'Derrick Rose'), player(4, 'Kobe Bryant'), player(5, 'Zion Williamson')],
};
const tap = (state: string, name: string, correct: boolean, feedback: BornFeedback): GuessRecord<BornFeedback> =>
  ({ playerId: feedback.round + 1, name, headshotUrl: null, correct, feedback, place: state });
const akron = { state: 'OH', stateName: 'Ohio', place: 'Akron' };

describe('Born and Raised', () => {
  it('does not call a high school a college', () => {
    expect(playerFacts({ ...player(1, 'Wade Boggs'), position: '3B', fromYear: 1982, toYear: 1999, college: 'Plant HS (Tampa, FL)' }, 'mlb'))
      .toBe('3B · 1982–1999 · High school: Plant HS (Tampa, FL)');
  });

  it('labels the college, so a school named for a state does not read as a birthplace', () => {
    expect(playerFacts({ ...player(1, 'Tom Van Arsdale'), position: 'G-F', fromYear: 1965, toYear: 1976, college: 'Indiana' }, 'nba', '2026-12-22'))
      .toBe('G-F · 1965–1977 · College: Indiana');
    expect(playerFacts(player(2, 'Kevin Garnett'), 'nfl', '2026-12-22')).toBe('G · 2004–2026');
  });

  describe('rounds', () => {
    it('scores a first-try hit 2, a second-try hit 1 and shows where each finished player was born', () => {
      const guesses = [
        tap('OH', 'Ohio', true, { round: 0, state: 'OH', points: 2, answer: akron }),
        tap('MD', 'Maryland', false, { round: 1, state: 'MD', miles: 30, direction: 'southwest', nextDoor: true }),
        tap('DC', 'District of Columbia', true, { round: 1, state: 'DC', points: 1, answer: { state: 'DC', stateName: 'District of Columbia', place: 'Washington, D.C.' } }),
        tap('TX', 'Texas', false, { round: 2, state: 'TX', miles: 900, direction: 'northeast' }),
      ];
      const rounds = bornRounds(payload, guesses, null);

      expect(rounds.map((r) => r.points)).toEqual([2, 1, 0, 0, 0]);
      expect(rounds.map((r) => r.answer?.state ?? null)).toEqual(['OH', 'DC', null, null, null]);
      expect(rounds[2].guesses.length).toBe(1);
    });

    it('marks each player for sharing with dots, not squares', () => {
      const rounds = bornRounds(payload, [
        tap('OH', 'Ohio', true, { round: 0, state: 'OH', points: 2, answer: akron }),
        tap('MD', 'Maryland', false, { round: 1, state: 'MD', miles: 30, direction: 'southwest' }),
        tap('DC', 'District of Columbia', true, { round: 1, state: 'DC', points: 1, answer: akron }),
        tap('TX', 'Texas', false, { round: 2, state: 'TX', miles: 900, direction: 'northeast' }),
        tap('OK', 'Oklahoma', false, { round: 2, state: 'OK', miles: 700, direction: 'northeast', answer: akron }),
      ], null);
      expect(shareMarks(rounds)).toBe('●◐○○○');
    });

    it('names the town and state, or the state alone', () => {
      expect(placeName(akron)).toBe('Akron, Ohio');
      expect(placeName({ state: 'NY', stateName: 'New York', place: 'New York' })).toBe('New York');
      expect(placeName({ state: 'NY', stateName: 'New York', place: null })).toBe('New York');
      expect(placeName({ state: 'DC', stateName: 'District of Columbia', place: 'Washington' })).toBe('Washington, D.C.');
    });

    it('puts a birthplace on its town, inside its state, and Alaska and Hawaii in their boxes', () => {
      const at = (lat: number, lon: number, code: string) => {
        const p = mapPoint(lat, lon);
        const st = US_STATES.find((s) => s.code === code)!;
        return Math.hypot(p.x - st.x, p.y - st.y);
      };
      // Each town lies within a few dozen map units of its state's middle.
      expect(at(41.08, -81.52, 'OH')).toBeLessThan(40); // Akron
      expect(at(41.88, -87.63, 'IL')).toBeLessThan(80); // Chicago
      expect(at(61.22, -149.9, 'AK')).toBeLessThan(90); // Anchorage
      expect(at(21.31, -157.86, 'HI')).toBeLessThan(90); // Honolulu
      // Without a point, the pin goes to the state's middle.
      const ohio = US_STATES.find((s) => s.code === 'OH')!;
      expect(pinPoint(akron)).toEqual({ x: ohio.x, y: ohio.y });
      expect(pinPoint({ ...akron, latitude: 41.08, longitude: -81.52 })).toEqual(mapPoint(41.08, -81.52));
    });

    it('draws a miss as an arrow from the guessed state, the way to go and as long as the miles', () => {
      const texas = US_STATES.find((s) => s.code === 'TX')!;
      const near = missArrow(tap('TX', 'Texas', false, { round: 0, state: 'TX', miles: 300, direction: 'north' }))!;
      expect(near.x1).toBe(texas.x);
      expect(near.y1).toBe(texas.y);
      expect(near.x2).toBe(texas.x);
      expect(near.y2).toBeLessThan(texas.y);
      const far = missArrow(tap('TX', 'Texas', false, { round: 0, state: 'TX', miles: 1200, direction: 'northeast' }))!;
      expect(far.x2).toBeGreaterThan(texas.x);
      expect(texas.y - far.y2).toBeGreaterThan(texas.y - near.y2 - 1);
      // Very far misses are capped so the arrow stays on the map; a hit has none.
      const huge = missArrow(tap('TX', 'Texas', false, { round: 0, state: 'TX', miles: 5000, direction: 'east' }))!;
      expect(huge.x2 - huge.x1).toBeLessThanOrEqual(260);
      expect(missArrow(tap('OH', 'Ohio', true, { round: 0, state: 'OH', points: 2, answer: akron }))).toBeNull();
      // Alaska and Hawaii sit in boxes at the bottom left, so no arrow is drawn from them.
      expect(missArrow(tap('AK', 'Alaska', false, { round: 0, state: 'AK', miles: 3400, direction: 'southeast' }))).toBeNull();
      expect(missArrow(tap('HI', 'Hawaii', false, { round: 0, state: 'HI', miles: 2600, direction: 'northeast' }))).toBeNull();
    });

    it('puts Canadian and American towns inside their province or state on the NHL map', () => {
      // A place's outline box, from the numbers in its SVG path.
      const box = (code: string) => {
        const n = NA_PLACES.find((p) => p.code === code)!.d.match(/-?\d+(\.\d+)?/g)!.map(Number);
        const xs = n.filter((_, i) => i % 2 === 0), ys = n.filter((_, i) => i % 2 === 1);
        return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
      };
      const inside = (lat: number, lon: number, code: string) => {
        const p = naMapPoint(lat, lon), b = box(code);
        return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
      };
      expect(inside(43.65, -79.38, 'ON')).toBe(true); // Toronto
      expect(inside(50.45, -104.62, 'SK')).toBe(true); // Regina
      expect(inside(44.65, -63.58, 'NS')).toBe(true); // Halifax
      expect(inside(49.28, -123.12, 'BC')).toBe(true); // Vancouver
      expect(inside(44.98, -93.27, 'MN')).toBe(true); // Minneapolis
      expect(inside(61.22, -149.9, 'AK')).toBe(true); // Anchorage, where Alaska really is on this map
      expect(pinPoint({ state: 'ON', stateName: 'Ontario', place: 'Toronto', latitude: 43.65, longitude: -79.38 }, NA_MAP)).toEqual(naMapPoint(43.65, -79.38));
    });

    it('has the provinces, territories and every state but Hawaii on the NHL map, and arrows from Alaska there', () => {
      expect(NA_PLACES.length).toBe(63);
      expect(NA_PLACES.map((p) => p.code)).toEqual(expect.arrayContaining(['ON', 'QC', 'PE', 'NU', 'AK', 'DC']));
      expect(NA_PLACES.some((p) => p.code === 'HI')).toBe(false);
      expect(mapFor('nhl')).toBe(NA_MAP);
      expect(mapFor('mlb').places).toBe(US_STATES);
      expect(missArrow(tap('AK', 'Alaska', false, { round: 0, state: 'AK', miles: 2000, direction: 'southeast' }), NA_MAP)).not.toBeNull();
      const ontario = NA_PLACES.find((p) => p.code === 'ON')!;
      const west = missArrow(tap('ON', 'Ontario', false, { round: 0, state: 'ON', miles: 900, direction: 'west' }), NA_MAP)!;
      expect([west.x1, west.y1]).toEqual([ontario.x, ontario.y]);
      expect(west.x2).toBeLessThan(ontario.x);
    });

    it('has a map outline for all fifty states and DC', () => {
      expect(US_STATES.length).toBe(51);
      expect(US_STATES.every((s) => s.d.startsWith('M'))).toBe(true);
    });
  });

  describe('page', () => {
    let fixture: ComponentFixture<BornAndRaised>;
    let http: HttpTestingController;
    let el: HTMLElement;

    async function open(overrides = {}) {
      TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
      fixture = TestBed.createComponent(BornAndRaised);
      http = TestBed.inject(HttpTestingController);
      el = fixture.nativeElement;
      await fixture.whenStable();
      http.expectOne('/api/born-and-raised/daily').flush(gameState({ game: 'born-and-raised', maxGuesses: 10, payload, ...overrides }));
      await fixture.whenStable();
    }

    const dots = () => [...el.querySelectorAll('.dots i')].map((i) => i.className);
    const path = (code: string) => [...el.querySelectorAll<SVGPathElement>('.map path')].find((p) => p.getAttribute('aria-label') === US_STATES.find((s) => s.code === code)!.name)!;

    afterEach(() => http.verify());

    it('shows the first player, a map with every state and no player search', async () => {
      await open();

      expect(el.querySelector('.player strong')?.textContent).toBe('LeBron James');
      expect(el.querySelector('.player .kb-label')?.textContent).toContain('Player 1 of 5');
      expect(el.querySelectorAll('.map path').length).toBe(51);
      expect(el.querySelector('app-player-search')).toBeNull();
      expect(dots()).toEqual(['', '', '', '', '']);
      expect(el.querySelectorAll('.small button').length).toBe(9);
    });

    it('plays the NHL edition on a map of Canada and the US, with the small provinces as buttons', async () => {
      TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
      fixture = TestBed.createComponent(BornAndRaised);
      fixture.componentRef.setInput('league', 'nhl');
      http = TestBed.inject(HttpTestingController);
      el = fixture.nativeElement;
      await fixture.whenStable();
      http.expectOne('/api/born-and-raised/daily?league=nhl').flush(gameState({ game: 'born-and-raised', league: 'nhl', maxGuesses: 10, payload }));
      await fixture.whenStable();

      expect(el.querySelectorAll('.map path').length).toBe(63);
      expect(el.querySelector('.map svg')?.getAttribute('aria-label')).toBe('Map of Canada and the United States');
      expect([...el.querySelectorAll('.small button')].slice(0, 3).map((b) => b.textContent?.trim())).toEqual(['PE', 'NS', 'NB']);
      expect(el.querySelector('.pick option')?.textContent).toBe('Choose a province or state…');
      expect(el.querySelector('.help')?.textContent).toContain('born in Canada or the United States');
    });

    it('picks a state on a tap and guesses it on Guess, by postal code', async () => {
      await open();

      path('OH').dispatchEvent(new MouseEvent('click'));
      await fixture.whenStable();
      const button = el.querySelector<HTMLButtonElement>('.pick .kb-btn')!;
      expect(button.textContent?.trim()).toBe('Guess Ohio');
      expect(path('OH').classList).toContain('picked');

      button.click();
      const request = http.expectOne('/api/born-and-raised/7/guess');
      expect(request.request.body.place).toBe('OH');
      expect(request.request.body.playerId).toBeUndefined();
      request.flush(gameState({
        game: 'born-and-raised', maxGuesses: 10, payload,
        guesses: [tap('OH', 'Ohio', true, { round: 0, state: 'OH', points: 2, answer: akron })],
      }));
      await fixture.whenStable();

      expect(el.querySelector('.player strong')?.textContent).toBe('Kevin Durant');
      expect(el.querySelector('.note')?.textContent).toContain('LeBron James was born in Akron, Ohio · +2');
      expect(dots()).toEqual(['hit', '', '', '', '']);
    });

    it('shows why a guess was turned away while the day is still on', async () => {
      await open();

      path('OH').dispatchEvent(new MouseEvent('click'));
      await fixture.whenStable();
      el.querySelector<HTMLButtonElement>('.pick .kb-btn')!.click();
      http.expectOne('/api/born-and-raised/7/guess').flush({ error: 'You already tried Ohio.' }, { status: 400, statusText: 'Bad Request' });
      await fixture.whenStable();

      expect(el.querySelector('.kb-toast')?.textContent).toContain('You already tried Ohio.');
    });

    it('tells a miss how far off and which way, and greys the state out', async () => {
      await open({ guesses: [tap('MD', 'Maryland', false, { round: 0, state: 'MD', miles: 1234, direction: 'northwest', nextDoor: true })] });

      expect(el.querySelector('.note')?.textContent).toContain('Not Maryland, but next door · 1,234 miles off, go northwest');
      expect(el.querySelector('.note')?.classList).toContain('warm');
      expect(path('MD').classList).toContain('tried');
      expect(el.querySelector('.map .arrow line')).not.toBeNull();
      // Under the map, so a result never pushes the map down.
      expect(el.querySelector('.map + .note')).not.toBeNull();
      expect(el.querySelector<HTMLButtonElement>('.small button:nth-child(8)')?.disabled).toBe(true);
    });

    it('scores the day out of 10 when it is over and shares it with dot marks', async () => {
      const hit = (round: number, state: string) => tap(state, state, true, { round, state, points: 2, answer: { state, stateName: state, place: null } });
      const guesses = [hit(0, 'OH'), hit(1, 'DC'), hit(2, 'IL'), hit(3, 'PA'),
        tap('SC', 'South Carolina', false, { round: 4, state: 'SC', miles: 120, direction: 'north' }),
        tap('NC', 'North Carolina', true, { round: 4, state: 'NC', points: 1, answer: { state: 'NC', stateName: 'North Carolina', place: 'Salisbury' } })];
      const answer = { players: payload.players.map((p, i) => ({ playerId: p.playerId, name: p.name, state: ['OH', 'DC', 'IL', 'PA', 'NC'][i], stateName: '', place: null })) };
      await open({ status: 'won', guesses, answer });

      expect(el.querySelector('.kb-result-who .kb-label')?.textContent).toBe('9 of 10 points');
      expect(el.querySelector('.kb-result-who strong')?.textContent).toBe('5 of 5 placed');
      expect(dots()).toEqual(['hit', 'hit', 'hit', 'hit', 'half']);
      expect(el.querySelectorAll('.map .tag').length).toBe(5);
      expect(el.querySelector('.pick')).toBeNull();
    });
  });
});
