import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GuessRecord } from '../../core/game-api';
import { gameState } from '../../core/testing';
import { mapLatLon, mapPoint } from '../born-and-raised/projection';
import { MAP_HEIGHT, MAP_WIDTH } from '../born-and-raised/us-map';
import { HomeField, ZOOM, HomeFieldFeedback, HomeFieldPayload, homeFieldRounds, pinPlace, pinPoint, placeName, shareMarks, venueFacts } from './home-field';

const payload: HomeFieldPayload = {
  venues: [
    { name: 'SoFi Stadium', teams: ['Rams', 'Chargers'], from: 2020 },
    { name: 'Lambeau Field', teams: ['Packers'], from: 1957 },
    { name: 'Kingdome', teams: ['Seahawks'], from: 1976, to: 1999 },
    { name: 'Astrodome', teams: ['Oilers'], from: 1968, to: 1996 },
    { name: 'Orange Bowl', teams: ['Dolphins'], from: 1966, to: 1986 },
  ],
};
const sofi = { name: 'SoFi Stadium', city: 'Inglewood', state: 'CA', latitude: 33.9535, longitude: -118.3392 };
const pinFor = (round: number, place: string, miles: number, points: number, answer = sofi): GuessRecord<HomeFieldFeedback> =>
  ({ playerId: 0, name: 'California', headshotUrl: null, correct: points > 0, place, feedback: { round, miles, points, answer, ...(points < 3 ? { direction: 'east' } : {}) } });

describe('Home Field', () => {
  it('reads a point on the map back to where it is, so a pin lands where it was tapped', () => {
    for (const [lat, lon] of [[33.95, -118.34], [44.5, -88.06], [25.96, -80.24], [47.6, -122.33], [42.77, -78.79]]) {
      const at = mapPoint(lat, lon);
      const back = mapLatLon(at.x, at.y);
      expect(back.latitude).toBeCloseTo(lat, 1);
      expect(back.longitude).toBeCloseTo(lon, 1);
    }
    const lambeau = mapPoint(44.5, -88.06);
    expect(pinPlace(lambeau.x, lambeau.y)).toBe('44.50,-88.06');
    expect(pinPoint('44.50,-88.06')).toEqual(lambeau);
    expect(pinPoint('IL')).toBeNull();
  });

  it('words a venue by its teams and years, and where it is by town and state', () => {
    expect(venueFacts(payload.venues[0])).toBe('Rams, Chargers · since 2020');
    expect(venueFacts(payload.venues[2])).toBe('Seahawks · 1976–1999');
    expect(placeName(sofi)).toBe('Inglewood, California');
    expect(placeName({ ...sofi, city: 'Washington', state: 'DC' })).toBe('Washington, D.C.');
  });

  it('scores each round by its pin and shares one mark per venue', () => {
    const rounds = homeFieldRounds(payload, [pinFor(0, '33.95,-118.34', 2, 3), pinFor(1, '42.00,-88.00', 170, 1)], null);
    expect(rounds.map((r) => r.points)).toEqual([3, 1, 0, 0, 0]);
    expect(rounds.map((r) => r.answer?.city ?? null)).toEqual(['Inglewood', 'Inglewood', null, null, null]);
    expect(shareMarks([...rounds.slice(0, 2), { ...rounds[2], points: 2 }, rounds[3]])).toBe('●◔◐○');
  });

  describe('page', () => {
    let fixture: ComponentFixture<HomeField>;
    let http: HttpTestingController;
    let el: HTMLElement;

    async function open(overrides = {}) {
      TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
      fixture = TestBed.createComponent(HomeField);
      http = TestBed.inject(HttpTestingController);
      el = fixture.nativeElement;
      await fixture.whenStable();
      http.expectOne('/api/home-field/daily').flush(gameState({ game: 'home-field', maxGuesses: 15, payload, ...overrides }));
      await fixture.whenStable();
    }

    const dots = () => [...el.querySelectorAll('.dots i')].map((i) => i.className);
    const svg = () => el.querySelector<SVGSVGElement>('.map svg')!;
    /** Taps the map at a point in map units, as if it were drawn at its own size. */
    async function tapAt(x: number, y: number) {
      svg().getBoundingClientRect = () => ({ left: 0, top: 0, width: MAP_WIDTH, height: MAP_HEIGHT, right: MAP_WIDTH, bottom: MAP_HEIGHT, x: 0, y: 0, toJSON: () => ({}) });
      const california = [...el.querySelectorAll<SVGPathElement>('.map path')][4];
      california.dispatchEvent(new MouseEvent('click', { clientX: x, clientY: y, bubbles: true }));
      await fixture.whenStable();
    }

    afterEach(() => http.verify());

    it('shows the first venue and a map with no player search', async () => {
      await open();

      expect(el.querySelector('.venue strong')?.textContent).toBe('SoFi Stadium');
      expect(el.querySelector('.venue small')?.textContent).toBe('Rams, Chargers · since 2020');
      expect(el.querySelectorAll('.map path').length).toBe(51);
      expect(el.querySelector('app-player-search')).toBeNull();
      expect(el.querySelector<HTMLButtonElement>('.drop-row .kb-btn')?.disabled).toBe(true);
      expect(dots()).toEqual(['', '', '', '', '']);
    });

    it('drops a pin where the map is tapped and sends it as latitude and longitude', async () => {
      await open();
      const at = mapPoint(33.95, -118.34);

      await tapAt(at.x, at.y);
      expect(el.querySelector('.aim')).not.toBeNull();
      const button = el.querySelector<HTMLButtonElement>('.drop-row .kb-btn')!;
      expect(button.disabled).toBe(false);

      button.click();
      const request = http.expectOne('/api/home-field/7/guess');
      expect(request.request.body.place).toBe('33.95,-118.34');
      request.flush(gameState({ game: 'home-field', maxGuesses: 15, payload, guesses: [pinFor(0, '33.95,-118.34', 1, 3)] }));
      await fixture.whenStable();

      expect(el.querySelector('.venue strong')?.textContent).toBe('Lambeau Field');
      expect(el.querySelector('.note')?.textContent).toContain('SoFi Stadium is in Inglewood, California · right on it · +3');
      expect(el.querySelector('.note')?.classList).toContain('hit');
      expect(el.querySelector('.aim')).toBeNull();
      expect(dots()).toEqual(['hit', '', '', '', '']);
      // The last venue's pin and the player's stay up until the next pin is aimed.
      expect(el.querySelectorAll('.map .tag').length).toBe(1);
      expect(el.querySelectorAll('.map .mine').length).toBe(1);
    });

    it('zooms in on the first tap, so a second one can fine-tune the pin, and out again', async () => {
      await open();
      const at = mapPoint(41.9, -87.6);
      await tapAt(at.x, at.y);
      const [x, y, width] = svg().getAttribute('viewBox')!.split(' ').map(Number);
      expect(width).toBeCloseTo(MAP_WIDTH / ZOOM, 5);

      // Thirty pixels to the right is now ten map units, and the map holds still.
      const box = svg().getAttribute('viewBox');
      await tapAt((at.x - x) * ZOOM + 30, (at.y - y) * ZOOM);
      expect(svg().getAttribute('viewBox')).toBe(box);
      el.querySelector<HTMLButtonElement>('.drop-row .kb-btn')!.click();
      const request = http.expectOne('/api/home-field/7/guess');
      expect(pinPoint(request.request.body.place)!.x).toBeCloseTo(at.x + 10, 0);
      request.flush({ error: 'no' }, { status: 400, statusText: 'Bad Request' });
      await fixture.whenStable();

      el.querySelector<HTMLButtonElement>('.whole')!.click();
      await fixture.whenStable();
      expect(svg().getAttribute('viewBox')).toBe(`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`);
      expect(el.querySelector('.aim')).not.toBeNull();
    });

    it('moves the pin with the arrow keys and drops it with Enter', async () => {
      await open();
      svg().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', shiftKey: true }));
      svg().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      await fixture.whenStable();
      const request = http.expectOne('/api/home-field/7/guess');
      expect(request.request.body.place).toBe(pinPlace(560 - 16, 260));
      request.flush({ error: 'Drop the pin inside the lower 48 states.' }, { status: 400, statusText: 'Bad Request' });
      await fixture.whenStable();
      expect(el.querySelector('.kb-toast')?.textContent).toContain('Drop the pin inside the lower 48 states.');
    });

    it('tells a far pin how far off it was, with a line to the venue', async () => {
      await open({ guesses: [pinFor(0, '40.00,-75.50', 2391, 0)] });

      expect(el.querySelector('.note')?.textContent).toContain('SoFi Stadium is in Inglewood, California · 2,391 miles off · no points');
      expect(el.querySelector('.map .link')).not.toBeNull();
      expect(dots()).toEqual(['miss', '', '', '', '']);
    });

    it('scores the day out of 15 when it is over and pins every venue', async () => {
      const guesses = [pinFor(0, '33.95,-118.34', 1, 3), pinFor(1, '44.50,-88.06', 3, 3), pinFor(2, '47.60,-122.33', 0, 3),
        pinFor(3, '30.00,-95.00', 80, 2), pinFor(4, '27.00,-81.00', 200, 1)];
      const answer = { venues: payload.venues.map((v) => ({ ...sofi, name: v.name, teams: v.teams, from: v.from, to: v.to })) };
      await open({ status: 'won', guesses, answer });

      expect(el.querySelector('.kb-result-who .kb-label')?.textContent).toBe('12 of 15 points');
      expect(el.querySelector('.kb-result-who strong')?.textContent).toBe('5 of 5 on the map');
      expect(dots()).toEqual(['hit', 'hit', 'hit', 'half', 'half']);
      expect(el.querySelectorAll('.map .tag').length).toBe(5);
      expect(el.querySelector('.drop-row')).toBeNull();
    });
  });
});
