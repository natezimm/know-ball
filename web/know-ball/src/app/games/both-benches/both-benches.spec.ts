import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GuessRecord } from '../../core/game-api';
import { gameState } from '../../core/testing';
import { BenchFeedback, BenchPayload, BothBenches, benchSquares, missNote, shareGrid, squareName, squareOf } from './both-benches';

const team = (teamId: number, name: string, abbreviation: string) => ({ teamId, name, abbreviation, logoUrl: null });
const payload: BenchPayload = {
  rows: [team(1, 'Boston Celtics', 'BOS'), team(2, 'Chicago Bulls', 'CHI'), team(3, 'Miami Heat', 'MIA')],
  columns: [team(4, 'Los Angeles Lakers', 'LAL'), team(5, 'New York Knicks', 'NYK'), team(6, 'Phoenix Suns', 'PHX')],
  maxMisses: 3,
};
const named = (square: number, name: string, correct: boolean, feedback: Partial<BenchFeedback> = {}): GuessRecord<BenchFeedback> =>
  ({ playerId: name.length + square * 100, name, headshotUrl: null, correct, feedback: { square, ...feedback }, place: String(square) });

describe('Both Benches', () => {
  describe('board', () => {
    it('lays out nine squares row by row, each with its two teams and what was named there', () => {
      const squares = benchSquares(payload, [named(0, 'Rajon Rondo', true), named(4, 'Kobe Bryant', false, { row: false, column: false }), named(4, 'Derrick Rose', true)]);

      expect(squares.length).toBe(9);
      expect(squareName(squares[5])).toBe('Chicago Bulls × Phoenix Suns');
      expect(squares[0].filled?.name).toBe('Rajon Rondo');
      expect(squares[4].filled?.name).toBe('Derrick Rose');
      expect(squares[4].missed.map((g) => g.name)).toEqual(['Kobe Bryant']);
      expect(squares.filter((s) => s.filled).length).toBe(2);
    });

    it('reads the square from the saved place, or from the feedback of an older save', () => {
      expect(squareOf(named(7, 'A', true))).toBe(7);
      expect(squareOf({ ...named(3, 'A', true), place: undefined })).toBe(3);
    });

    it('tells a miss which of the two teams the player had', () => {
      const square = benchSquares(payload, [])[0];
      expect(missNote(named(0, 'Shaquille O\'Neal', false, { row: false, column: true }), square)).toBe("Shaquille O'Neal played for the Los Angeles Lakers, but never the Boston Celtics.");
      expect(missNote(named(0, 'Paul Pierce', false, { row: true, column: false }), square)).toBe('Paul Pierce played for the Boston Celtics, but never the Los Angeles Lakers.');
      expect(missNote(named(0, 'Tim Duncan', false, { row: false, column: false }), square)).toBe('Tim Duncan played for neither team.');
    });

    it('shares the grid with dots, a row a line', () => {
      const squares = benchSquares(payload, [named(0, 'A', true), named(4, 'B', true), named(8, 'C', true), named(5, 'D', true)]);
      expect(shareGrid(squares)).toEqual(['●○○', '○●●', '○○●']);
    });
  });

  describe('page', () => {
    let fixture: ComponentFixture<BothBenches>;
    let http: HttpTestingController;
    let el: HTMLElement;

    async function open(overrides = {}) {
      TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
      fixture = TestBed.createComponent(BothBenches);
      http = TestBed.inject(HttpTestingController);
      el = fixture.nativeElement;
      await fixture.whenStable();
      http.expectOne('/api/both-benches/daily').flush(gameState({ game: 'both-benches', maxGuesses: 9, payload, ...overrides }));
      await fixture.whenStable();
    }

    const cells = () => [...el.querySelectorAll<HTMLButtonElement>('.cell')];

    afterEach(() => http.verify());

    it('shows six teams, nine empty squares and no guess box until a square is chosen', async () => {
      await open();

      expect([...el.querySelectorAll('.team .tn')].map((t) => t.textContent)).toEqual(
        ['Los Angeles Lakers', 'New York Knicks', 'Phoenix Suns', 'Boston Celtics', 'Chicago Bulls', 'Miami Heat']);
      expect(cells().length).toBe(9);
      expect(cells()[0].getAttribute('aria-label')).toBe('Boston Celtics × Los Angeles Lakers: empty');
      expect(el.querySelector('app-player-search')).toBeNull();
      expect(el.querySelectorAll('.strikes i').length).toBe(3);

      cells()[5].click();
      await fixture.whenStable();
      expect(el.querySelector('.ask .kb-label')?.textContent).toBe('Chicago Bulls × Phoenix Suns');
      expect(el.querySelector('app-player-search')).not.toBeNull();
      expect(cells()[5].classList).toContain('on');
    });

    it('sends the chosen square with the name and fills it', async () => {
      await open();
      cells()[0].click();
      await fixture.whenStable();

      (fixture.componentInstance as unknown as { name(square: number, id: number): void }).name(0, 42);
      const request = http.expectOne('/api/both-benches/7/guess');
      expect(request.request.body.square).toBe(0);
      expect(request.request.body.playerId).toBe(42);
      expect(request.request.body.requestId).toBeTruthy();
      request.flush(gameState({ game: 'both-benches', maxGuesses: 9, payload, guesses: [named(0, 'Rajon Rondo', true)] }));
      await fixture.whenStable();

      expect(cells()[0].classList).toContain('filled');
      expect(cells()[0].textContent).toContain('Rajon Rondo');
      expect(el.querySelector('.note')?.textContent).toContain('Rajon Rondo fills Boston Celtics × Los Angeles Lakers.');
      // The next empty square is chosen for the next name.
      expect(cells()[1].classList).toContain('on');
    });

    it('counts misses on the strikes and marks the square tried', async () => {
      await open({ guesses: [named(2, 'Tim Duncan', false, { row: false, column: false })] });

      expect(el.querySelectorAll('.strikes i.used').length).toBe(1);
      expect(cells()[2].classList).toContain('missed');
      expect(el.querySelector('.note')?.textContent).toContain('Tim Duncan played for neither team.');
    });

    it('asks before stopping, then ends the grid', async () => {
      await open({ guesses: [named(0, 'Rajon Rondo', true)] });

      el.querySelector<HTMLButtonElement>('.stop .kb-link')!.click();
      await fixture.whenStable();
      expect(el.querySelector('.stop span')?.textContent).toContain('End the grid with 1 filled? It takes 6 to win.');
      el.querySelector<HTMLButtonElement>('.stop .kb-btn.primary')!.click();
      http.expectOne('/api/both-benches/7/give-up').flush(gameState({
        game: 'both-benches', maxGuesses: 9, payload, status: 'lost', gaveUp: true, guesses: [named(0, 'Rajon Rondo', true)],
        answer: { squares: Array.from({ length: 9 }, (_, square) => ({ square, count: 12, best: [{ playerId: 1, name: 'Best Known', headshotUrl: null }] })) } as never,
      }));
      await fixture.whenStable();
      http.expectOne('/api/both-benches/7/crowd').flush({ plays: 0, deepCuts: 0, squares: [] });
      await fixture.whenStable();

      expect(el.querySelector('.kb-result-who .kb-label')?.textContent).toBe('1 of 9 points');
    });

    it('once over, shows how rare each name was and the deep cuts score, and shares it', async () => {
      const guesses = [named(0, 'Rajon Rondo', true), named(4, 'Derrick Rose', true)];
      const answer = { squares: Array.from({ length: 9 }, (_, square) => ({ square, count: 20 + square, best: [{ playerId: 1, name: 'Best Known', headshotUrl: null }] })) };
      await open({ status: 'lost', guesses, answer });

      const squares = Array.from({ length: 9 }, (_, square) => ({
        square, filled: 10, percent: square === 0 ? 4 : 60,
        mine: square === 0 || square === 4 ? { playerId: guesses[square === 0 ? 0 : 1].playerId, name: '', headshotUrl: null, count: 1 } : null,
        popular: [{ playerId: 9, name: 'Popular Pick', headshotUrl: null, count: 6 }],
      }));
      http.expectOne('/api/both-benches/7/crowd').flush({ plays: 25, deepCuts: 136, squares });
      await fixture.whenStable();

      expect(cells()[0].querySelector('.pct')?.textContent).toBe('4%');
      expect(cells()[0].querySelector('.pct')?.classList).toContain('rare');
      expect(cells()[4].querySelector('.pct')?.textContent).toBe('60%');
      expect(cells()[1].textContent).toContain('21 fit');
      // Each square is named by what it shows, then where it is.
      expect(cells()[1].getAttribute('aria-label')).toMatch(/^21 fit: /);
      expect(cells()[0].getAttribute('aria-label')).toMatch(/^Rajon Rondo 4%: /);
      expect(el.querySelector('.deep')?.textContent).toContain('136 deep cuts');
      expect(el.querySelector('.deep')?.textContent).toContain('25 other players finished this grid');
      // The best-known names stay, with the crowd's picks under them.
      expect([...el.querySelectorAll('.answers li:first-child .list')].map((l) => l.textContent)).toEqual(['Best known: Best Known', 'Most named: Popular Pick 24%']);
      expect((fixture.componentInstance as unknown as { shareRows(): string[] }).shareRows().at(-1)).toBe('Deep cuts 136');
      expect(el.querySelector('app-player-search')).toBeNull();
    });

    it('gives the first to finish no score or shares, since there is nobody to compare with', async () => {
      const answer = { squares: Array.from({ length: 9 }, (_, square) => ({ square, count: 20, best: [{ playerId: 1, name: 'Best Known', headshotUrl: null }] })) };
      await open({ status: 'lost', guesses: [named(0, 'Rajon Rondo', true)], answer });
      const squares = Array.from({ length: 9 }, (_, square) => ({
        square, filled: 0, percent: 0, mine: square === 0 ? { playerId: 11, name: 'Rajon Rondo', headshotUrl: null, count: 0 } : null, popular: [],
      }));
      http.expectOne('/api/both-benches/7/crowd').flush({ plays: 0, deepCuts: 0, squares });
      await fixture.whenStable();

      expect(el.querySelector('.pct')).toBeNull();
      expect(el.querySelector('.deep')).toBeNull();
      expect(el.querySelector('.first')?.textContent).toContain('You are the first to finish this grid');
      expect([...el.querySelectorAll('.answers li:first-child .list')].map((l) => l.textContent)).toEqual(['Best known: Best Known']);
      expect((fixture.componentInstance as unknown as { shareRows(): string[] }).shareRows()).toEqual(['●○○', '○○○', '○○○']);
    });

    it('does not ask for the crowd on a practice grid', async () => {
      await open({ status: 'lost', practice: true, date: null, number: null, guesses: [named(0, 'Rajon Rondo', true)],
        answer: { squares: Array.from({ length: 9 }, (_, square) => ({ square, count: 3, best: [] })) } });
      http.expectNone('/api/both-benches/7/crowd');
      expect(el.querySelector('.deep')).toBeNull();
    });
  });
});
