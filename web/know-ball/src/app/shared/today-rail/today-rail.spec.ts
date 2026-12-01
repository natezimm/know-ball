import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TodayEntry } from '../../core/game-api';
import { useMemoryStorage } from '../../games/letter-jacket/memory-storage';
import { TodayRail } from './today-rail';

const entry = (overrides: Partial<TodayEntry>): TodayEntry => ({
  game: 'scouting-report', league: 'nba', name: 'Scouting Report', available: true, number: 3, status: 'new', guesses: 0, maxGuesses: 8, ...overrides,
});

describe('TodayRail', () => {
  const original = globalThis.matchMedia;
  afterEach(() => { globalThis.matchMedia = original; });

  function stubWidth(wide: boolean) {
    globalThis.matchMedia = ((query: string) => ({
      matches: wide, media: query, addEventListener: () => {}, removeEventListener: () => {},
    })) as unknown as typeof matchMedia;
  }

  async function render(current: string) {
    useMemoryStorage();
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    const fixture = TestBed.createComponent(TodayRail);
    fixture.componentRef.setInput('current', current);
    await fixture.whenStable();
    return { fixture, http: TestBed.inject(HttpTestingController), el: fixture.nativeElement as HTMLElement };
  }

  it("lists today's puzzles by game, marks the one on screen and offers the next", async () => {
    stubWidth(true);
    const { fixture, http, el } = await render('scouting-report');
    http.expectOne('/api/me/today').flush([
      entry({}), entry({ league: 'nfl', status: 'won', guesses: 2 }), entry({ game: 'career-path', status: 'lost', guesses: 6 }),
    ]);
    await fixture.whenStable();

    expect(el.querySelector('.count')?.textContent).toContain('2 of 4 played');
    expect([...el.querySelectorAll('.name')].map((n) => n.textContent)).toEqual(['Scouting Report', 'Career Path', "Numbers Don't Lie"]);
    expect(el.querySelector('.chip[aria-current="page"]')?.getAttribute('href')).toBe('/scouting-report');
    expect(el.querySelector('.chip.done')?.getAttribute('href')).toBe('/scouting-report/nfl');
    expect(el.querySelector('.chip.missed')?.getAttribute('href')).toBe('/career-path');
    // The puzzle on screen is never the one suggested next.
    expect(el.querySelector('.go')?.getAttribute('href')).toBe('/numbers-dont-lie');
  });

  it('draws and fetches nothing on a narrow screen', async () => {
    stubWidth(false);
    const { http, el } = await render('career-path');
    http.expectNone('/api/me/today');
    expect(el.querySelector('aside')).toBeNull();
  });
});
