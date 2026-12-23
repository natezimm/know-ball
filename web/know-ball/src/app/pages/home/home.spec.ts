import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TodayEntry } from '../../core/game-api';
import { easternDate } from '../../core/games';
import { saveNumbersToday } from '../../core/numbers-today';
import { useMemoryStorage } from '../../games/letter-jacket/memory-storage';
import { Home, cardStatus, quizStatus } from './home';

const entry = (overrides: Partial<TodayEntry>): TodayEntry => ({
  game: 'scouting-report',
  league: 'nba',
  name: 'Scouting Report',
  available: true,
  number: 12,
  status: 'new',
  guesses: 0,
  maxGuesses: 8,
  ...overrides,
});

describe('Home', () => {
  let stats: unknown[] = [];
  beforeEach(() => { stats = []; useMemoryStorage(); });

  async function render(today: TodayEntry[] | 'down', paused: string[] = []) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    const fixture = TestBed.createComponent(Home);
    const http = TestBed.inject(HttpTestingController);
    const request = http.expectOne('/api/me/today');
    if (today === 'down') request.flush('boom', { status: 500, statusText: 'Server Error' });
    else request.flush(today);
    http.expectOne('/api/me/stats').flush(stats);
    http.expectOne('/api/games/paused').flush(paused);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  // A league tile reads as its league and status, as its link's label does.
  const badges = (el: HTMLElement) => [...el.querySelectorAll('.badge')].map((b) => b.classList.contains('league')
    ? `${b.querySelector('.lg')!.textContent!.trim()} · ${b.querySelector('.st')!.textContent!.trim()}`
    : b.textContent?.trim());

  it("shows the games with today's state", async () => {
    const el = await render([
      entry({ status: 'playing', guesses: 3 }),
      entry({ game: 'career-path', name: 'Career Path', status: 'won', guesses: 2, maxGuesses: 6 }),
      entry({ game: 'back-of-the-card', name: 'Back of the Card', number: 1 }),
    ]);

    expect([...el.querySelectorAll('.grid h2')].map((h) => h.textContent)).toEqual(['Letter Jacket', 'Scouting Report', 'Career Path', 'Back of the Card', 'Team Photo', 'Pass It On', 'Trophy Room', 'Wrong Locker', 'Draft Class', 'Born and Raised', 'Who Had More', 'Home Field', 'Both Benches', "Numbers Don't Lie"]);
    expect(badges(el)).toEqual(['Coming soon', 'Carry on · 3 of 8', 'Solved in 2', 'Play No. 1', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', "Play today's quiz"]);
    expect([...el.querySelectorAll('a.badge')].map((a) => a.getAttribute('href'))).toEqual(['/scouting-report', '/career-path', '/back-of-the-card', '/numbers-dont-lie']);
    // Letter Jacket, Team Photo, Pass It On, Trophy Room, Wrong Locker, Draft Class, Born and Raised, Who Had More, Home Field and Both Benches have no puzzle in this list, so four games are open.
    expect(el.querySelector('h1')?.textContent).toContain('Four ways');
    expect(el.querySelector('.badge.done')?.textContent?.trim()).toBe('Solved in 2');
    // A daily won today turns foil; the others stay plain card stock.
    expect([...el.querySelectorAll('.card.kb-foil h2')].map((h) => h.textContent)).toEqual(['Career Path']);
  });

  it('names each kind of game and shows a running daily streak', async () => {
    stats = [{ game: 'career-path', played: 4, wins: 4, currentStreak: 3, bestStreak: 3, distribution: [0, 1, 2, 1, 0, 0] }];
    const el = await render([entry({}), entry({ game: 'career-path' }), entry({ game: 'back-of-the-card' })]);

    expect([...el.querySelectorAll('.no')].map((n) => n.textContent)).toEqual(['Daily word', 'Daily', 'Daily', 'Daily', 'Daily', 'Daily', 'Daily', 'Daily', 'Daily', 'Daily', 'Daily', 'Daily', 'Daily', 'Daily quiz']);
    expect([...el.querySelectorAll('.streak')].map((n) => n.getAttribute('aria-label'))).toEqual(['3-day streak']);
  });

  it("dresses each card as its game's object, hidden from screen readers", async () => {
    const el = await render([entry({})]);
    const cards = [...el.querySelectorAll('.card')];

    expect(cards.map((c) => [...c.classList].find((k) => k.startsWith('g-')))).toEqual([
      'g-letter-jacket', 'g-scouting-report', 'g-career-path', 'g-back-of-the-card', 'g-team-photo', 'g-pass-it-on',
      'g-trophy-room', 'g-wrong-locker', 'g-draft-class', 'g-born-and-raised', 'g-who-had-more', 'g-home-field', 'g-both-benches', 'g-numbers-dont-lie',
    ]);
    for (const card of cards) {
      const piece = card.querySelector('app-card-object');
      expect(piece?.getAttribute('aria-hidden')).toBe('true');
      expect(piece?.firstElementChild).not.toBeNull();
    }
    // The pieces never change what a card says: its link is still labelled by the game and status alone.
    expect(cards[1].querySelector('a.badge')?.getAttribute('aria-label')).toBe('Scouting Report: Play No. 12');
  });

  it('counts fourteen ways when every game has a puzzle', async () => {
    const el = await render([
      entry({ game: 'letter-jacket', maxGuesses: 6 }), entry({}), entry({ game: 'career-path' }), entry({ game: 'back-of-the-card' }), entry({ game: 'team-photo', maxGuesses: 4 }), entry({ game: 'pass-it-on', maxGuesses: 3 }), entry({ game: 'trophy-room', maxGuesses: 4 }), entry({ game: 'wrong-locker', maxGuesses: 3 }), entry({ game: 'draft-class', maxGuesses: 3 }),
      entry({ game: 'born-and-raised', maxGuesses: 10 }), entry({ game: 'who-had-more', maxGuesses: 10 }), entry({ game: 'home-field', maxGuesses: 15 }), entry({ game: 'both-benches', maxGuesses: 9 }),
    ]);

    expect(el.querySelector('h1')?.textContent).toContain('Fourteen ways');
    expect(badges(el)).toEqual(['Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', "Play today's quiz"]);
  });

  it('shows a paused game as taking a break, with no link', async () => {
    const el = await render([entry({}), entry({ game: 'career-path' }), entry({ game: 'back-of-the-card' }), entry({ game: 'team-photo' }), entry({ game: 'pass-it-on' }), entry({ game: 'trophy-room' }), entry({ game: 'wrong-locker' }), entry({ game: 'draft-class', maxGuesses: 3 })], ['career-path', 'letter-jacket']);

    expect(badges(el)).toEqual(['Taking a break', 'Play No. 12', 'Taking a break', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', "Play today's quiz"]);
    expect(el.querySelector('a[href="/career-path"]')).toBeNull();
    expect(el.querySelector('h1')?.textContent).toContain('Eight ways');
  });

  it('still links to every game when the API is down', async () => {
    const el = await render('down');

    expect(el.querySelectorAll('a.badge').length).toBe(14);
    // The Today strip says so and offers to try again, rather than vanishing.
    expect(el.querySelector('.today.failed')?.textContent).toContain('could not be loaded');
  });

  it("sums up today's puzzles above the grid and points at the next one", async () => {
    const el = await render([
      entry({ status: 'won', guesses: 2 }),
      entry({ game: 'career-path', name: 'Career Path' }),
      entry({ game: 'back-of-the-card', name: 'Back of the Card', status: 'playing', guesses: 1 }),
    ]);
    expect(el.querySelector('.today p')?.textContent).toContain('1 of 4 played');
    const go = el.querySelector<HTMLAnchorElement>('.today-go')!;
    expect(go.getAttribute('href')).toBe('/back-of-the-card');
    expect(go.textContent).toContain('Carry on: Back of the Card');
    // The only red button on the page is the one in the strip; the tiles stay quiet unless they show a state.
    expect(el.querySelectorAll('.kb-btn.primary').length).toBe(1);
    expect(el.querySelector('.grid a[href="/back-of-the-card"]')?.classList).toContain('playing');
  });

  it('counts down to the next puzzles once everything is played', async () => {
    saveNumbersToday({ mode: 'daily', date: easternDate(), answeredCount: 5, correctCount: 3, complete: true });
    const el = await render([entry({ status: 'lost', guesses: 8 })]);
    expect(el.querySelector('.today p')?.textContent).toContain('2 of 2 played');
    expect(el.querySelector('.today-done')?.textContent).toContain('New puzzles in');
    expect(el.querySelector('.today-go')?.getAttribute('href')).toBe('/stats');
  });

  it('starts the new day whole when the countdown reaches midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-11-14T23:59:00-05:00'));
      saveNumbersToday({ mode: 'daily', date: '2026-11-14', answeredCount: 5, correctCount: 3, complete: true, dailyStreak: 4 });
      TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
      const fixture = TestBed.createComponent(Home);
      const http = TestBed.inject(HttpTestingController);
      http.expectOne('/api/me/today').flush([entry({ status: 'won', guesses: 2 })]);
      http.expectOne('/api/me/stats').flush([]);
      http.expectOne('/api/games/paused').flush([]);
      await fixture.whenStable();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('#today-title')?.textContent).toContain('Sat, Nov 14');
      expect(el.querySelector('.today-done')).not.toBeNull();

      vi.setSystemTime(new Date('2026-11-15T00:00:01-05:00'));
      (fixture.componentInstance as unknown as { rollover(): void }).rollover();
      http.expectOne('/api/me/today').flush([entry({ number: 13 })]);
      http.expectOne('/api/me/stats').flush([]);
      await fixture.whenStable();

      // Yesterday's finished quiz no longer counts as done, so the strip offers today's puzzles under today's date.
      expect(el.querySelector('#today-title')?.textContent).toContain('Sun, Nov 15');
      expect(el.querySelector('.today p')?.textContent).toContain('0 of 2 played');
      expect([...el.querySelectorAll('.card')].at(-1)!.querySelector('.badge')?.textContent?.trim()).toBe("Play today's quiz");
      http.verify();
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for availability before offering daily games', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    const fixture = TestBed.createComponent(Home);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(badges(el)).toEqual(['Checking today…', 'Checking today…', 'Checking today…', 'Checking today…', 'Checking today…', 'Checking today…', 'Checking today…', 'Checking today…', 'Checking today…', 'Checking today…', 'Checking today…', 'Checking today…', 'Checking today…', "Play today's quiz"]);
    expect([...el.querySelectorAll('a.badge')].map((a) => a.getAttribute('href'))).toEqual(['/numbers-dont-lie']);

    TestBed.inject(HttpTestingController).expectOne('/api/me/today').flush([
      entry({}), entry({ game: 'career-path', available: false, number: null }), entry({ game: 'back-of-the-card' }), entry({ game: 'team-photo' }), entry({ game: 'pass-it-on' }), entry({ game: 'trophy-room' }), entry({ game: 'wrong-locker' }), entry({ game: 'draft-class', maxGuesses: 3 }),
    ]);
    await fixture.whenStable();
    expect(badges(el)).toEqual(['Coming soon', 'Play No. 12', 'No puzzle today', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Play No. 12', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', "Play today's quiz"]);
    expect(el.querySelector('a[href="/career-path"]')).toBeNull();
  });

  it('shows an NFL badge with its own link once the NFL edition is live', async () => {
    const el = await render([
      entry({ status: 'won', guesses: 1 }),
      entry({ league: 'nfl', number: 2 }),
      entry({ game: 'career-path', name: 'Career Path', status: 'won', guesses: 1 }),
      entry({ game: 'career-path', name: 'Career Path', league: 'nfl', status: 'won', guesses: 1 }),
      entry({ game: 'back-of-the-card' }),
      entry({ game: 'team-photo' }),
    ]);

    expect(badges(el)).toEqual(['Coming soon', 'NBA · Solved in 1 guess', 'NFL · Play No. 2', 'NBA · Solved in 1 guess', 'NFL · Solved in 1 guess', 'Play No. 12', 'Play No. 12', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', "Play today's quiz"]);
    expect([...el.querySelectorAll('a.badge.edition')].map((a) => a.getAttribute('href'))).toEqual(['/scouting-report/nfl', '/career-path/nfl']);
    // Foil only once both editions are solved.
    expect([...el.querySelectorAll('.card.kb-foil h2')].map((h) => h.textContent)).toEqual(['Career Path']);
  });

  it('shows a badge for each live edition, NFL then MLB, and foils only when every one is solved', async () => {
    const el = await render([
      entry({ status: 'won', guesses: 1 }),
      entry({ league: 'mlb', number: 3 }),
      entry({ league: 'nfl', status: 'won', guesses: 1 }),
      entry({ game: 'career-path', name: 'Career Path', status: 'won', guesses: 1 }),
      entry({ game: 'career-path', name: 'Career Path', league: 'nfl', status: 'won', guesses: 1 }),
      entry({ game: 'career-path', name: 'Career Path', league: 'mlb', status: 'won', guesses: 2 }),
    ]);

    expect([...el.querySelectorAll('a.badge.edition')].map((a) => a.getAttribute('href')))
      .toEqual(['/scouting-report/nfl', '/scouting-report/mlb', '/career-path/nfl', '/career-path/mlb']);
    expect(el.querySelector('.grid a[href="/scouting-report/mlb"]')!.getAttribute('aria-label')).toBe('Scouting Report MLB: Play No. 3');
    // Career Path is all solved, one of them in two, so it is holo rather than gold.
    const foil = [...el.querySelectorAll('.card.kb-foil')];
    expect(foil.map((c) => c.querySelector('h2')!.textContent)).toEqual(['Career Path']);
    expect(foil[0].querySelector('.kb-shine.gold')).toBeNull();
  });

  it('shows an NHL badge under the NFL one, and foils the card only once all three are solved', async () => {
    const el = await render([
      entry({ status: 'won', guesses: 1 }),
      entry({ league: 'nfl', status: 'won', guesses: 1 }),
      entry({ league: 'nhl', status: 'won', guesses: 1 }),
      entry({ game: 'career-path', name: 'Career Path', status: 'won', guesses: 1 }),
      entry({ game: 'career-path', name: 'Career Path', league: 'nhl', number: 3 }),
      entry({ game: 'back-of-the-card' }),
      entry({ game: 'team-photo' }),
    ]);

    expect(badges(el)).toEqual([
      'Coming soon', 'NBA · Solved in 1 guess', 'NFL · Solved in 1 guess', 'NHL · Solved in 1 guess',
      'NBA · Solved in 1 guess', 'NHL · Play No. 3', 'Play No. 12', 'Play No. 12', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', 'Coming soon', "Play today's quiz",
    ]);
    expect([...el.querySelectorAll('a.badge.edition')].map((a) => a.getAttribute('href'))).toEqual(['/scouting-report/nfl', '/scouting-report/nhl', '/career-path/nhl']);
    expect(el.querySelector('.grid a[href="/career-path/nhl"]')!.getAttribute('aria-label')).toBe('Career Path NHL: Play No. 3');
    // Each tile carries its league's ball; with an odd number of leagues the first runs the full width.
    expect(el.querySelectorAll('.badge.league .ball').length).toBe(5);
    expect([...el.querySelectorAll('.leagues')].map((l) => l.classList.contains('odd'))).toEqual([true, false]);
    expect([...el.querySelectorAll('.card.kb-foil h2')].map((h) => h.textContent)).toEqual(['Scouting Report']);
  });

  it('words each state of a card', () => {
    const daily = { daily: 'scouting-report' as const };
    expect(cardStatus(daily, entry({ status: 'won', guesses: 1 }), true)).toEqual({ label: 'Solved in 1 guess', open: true, done: true, foil: 'gold' });
    expect(cardStatus(daily, entry({ status: 'won', guesses: 4 }), true).foil).toBe('holo');
    expect(cardStatus(daily, entry({ status: 'lost', guesses: 8 }), true)).toEqual({ label: 'Missed', open: true, done: true, missed: true });
    expect(cardStatus(daily, undefined, true)).toEqual({ label: 'Coming soon', open: false });
    expect(cardStatus(daily, undefined, false)).toEqual({ label: 'Play today', open: true });
  });

  it('words Team Photo by misses, not guesses', () => {
    const photo = { daily: 'team-photo' as const, limitsMisses: true };
    const today = (o: Partial<TodayEntry>) => entry({ game: 'team-photo', maxGuesses: 4, ...o });
    expect(cardStatus(photo, today({ status: 'won', guesses: 0 }), true)).toEqual({ label: 'Full photo', open: true, done: true, foil: 'gold' });
    expect(cardStatus(photo, today({ status: 'won', guesses: 2 }), true).foil).toBe('holo');
    expect(cardStatus(photo, today({ status: 'playing', guesses: 1 }), true).label).toBe('Carry on · 1 of 4 misses');
    expect(cardStatus(photo, today({ status: 'lost', guesses: 4 }), true).label).toBe('Missed');
  });

  it('words Born and Raised by points, a score on every finished day', () => {
    const card = { daily: 'born-and-raised' as const, scoresPoints: true };
    const today = (o: Partial<TodayEntry>) => entry({ game: 'born-and-raised', maxGuesses: 10, ...o });
    expect(cardStatus(card, today({ status: 'won', guesses: 10 }), true)).toEqual({ label: 'Scored 10 of 10', open: true, done: true, foil: 'gold' });
    expect(cardStatus(card, today({ status: 'won', guesses: 7 }), true).foil).toBe('holo');
    expect(cardStatus(card, today({ status: 'lost', guesses: 4 }), true)).toEqual({ label: 'Scored 4 of 10', open: true, done: true, foil: undefined });
    expect(cardStatus(card, today({ status: 'playing', guesses: 3 }), true).label).toBe('Carry on · 3 points');
    expect(cardStatus(card, today({}), true).label).toBe('Play No. 12');
  });

  it("shows today's quiz score and streak on its card once it is finished in this browser", async () => {
    saveNumbersToday({ mode: 'daily', date: easternDate(), answeredCount: 5, correctCount: 4, complete: true, dailyStreak: 2 });
    const el = await render([]);
    const card = [...el.querySelectorAll('.card')].at(-1)!;
    expect(card.querySelector('.badge')?.textContent?.trim()).toBe('Scored 4 of 5');
    expect(card.querySelector('.badge')?.classList).toContain('done');
    expect(card.classList).toContain('kb-foil');
    expect(card.querySelector('.streak')?.getAttribute('aria-label')).toBe('2-day streak');
  });

  it('words each state of the quiz card', () => {
    const play = "Play today's quiz";
    const today = { date: '2026-11-14', answered: 0, correct: 0, complete: false, streak: 0 };
    expect(quizStatus(play, null)).toEqual({ label: play, open: true });
    expect(quizStatus(play, today)).toEqual({ label: play, open: true });
    expect(quizStatus(play, { ...today, answered: 2, correct: 1 })).toEqual({ label: 'Carry on · 2 of 5', open: true, playing: true });
    expect(quizStatus(play, { ...today, answered: 5, correct: 5, complete: true }).foil).toBe('gold');
    expect(quizStatus(play, { ...today, answered: 5, correct: 3, complete: true }).foil).toBe('holo');
    expect(quizStatus(play, { ...today, answered: 5, correct: 2, complete: true })).toEqual({ label: 'Scored 2 of 5', open: true, done: true, foil: undefined });
  });
});
