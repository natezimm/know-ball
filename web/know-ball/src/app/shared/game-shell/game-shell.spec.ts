import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, ChangeDetectionStrategy, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { GameStore } from '../../core/game-store';
import { gameState, guess } from '../../core/testing';
import { GameShell } from './game-shell';

@Component({
  imports: [GameShell],
  providers: [GameStore],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <app-game-shell name="Scouting Report" practice [shareRows]="['🟩⬜']">
      <ng-template #help><p>How it works.</p></ng-template>
      <span answer class="extra">Celtics</span>
      <p class="board">The board</p>
    </app-game-shell>
  `,
})
class Host {}

describe('GameShell', () => {
  let fixture: ComponentFixture<Host>;
  let http: HttpTestingController;
  let store: GameStore;
  let el: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    TestBed.inject(ActivatedRoute).snapshot.data = { description: 'Scouting Report: guess the player.' };
    fixture = TestBed.createComponent(Host);
    http = TestBed.inject(HttpTestingController);
    store = fixture.debugElement.children[0].injector.get(GameStore);
    el = fixture.nativeElement;
    store.load('scouting-report');
    await fixture.whenStable();
  });

  afterEach(() => http.verify());

  async function flushDaily(state = gameState()) {
    http.expectOne('/api/scouting-report/daily').flush(state);
    await fixture.whenStable();
  }

  it('shows a loading note, then the puzzle number, the board and the guess box', async () => {
    expect(el.querySelector('.state')?.textContent).toContain('Loading');
    expect(el.querySelector('.board')).toBeNull();

    await flushDaily();

    expect(el.querySelector('h1')?.textContent).toBe('Scouting Report');
    expect(el.querySelector('.meta .kb-label')?.textContent).toContain('No. 12');
    expect(el.querySelector('.meta .kb-label')?.textContent).toContain('Oct 13');
    expect(el.querySelector('.board')?.textContent).toBe('The board');
    expect(el.querySelector('input')?.getAttribute('placeholder')).toBe('Guess 1 of 8: type a name');
    expect(el.querySelector('.result')).toBeNull();
  });

  it('says what the game is when the puzzle cannot be loaded, and not once it can', async () => {
    http.expectOne('/api/scouting-report/daily').flush('', { status: 504, statusText: 'Gateway Timeout' });
    await fixture.whenStable();
    expect(el.querySelector('.intro')?.textContent).toBe('Scouting Report: guess the player.');
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('could not be loaded');
    expect(el.querySelector('.kb-rules')?.textContent).toContain('How it works.');
    // The dialog behind the ? button keeps its own copy.
    expect(el.querySelector('.help')?.textContent).toContain('How it works.');

    store.retry();
    await flushDaily();
    expect(el.querySelector('.intro')).toBeNull();
    expect(el.querySelector('.kb-rules')).toBeNull();
  });

  it('marks one dot per guess used', async () => {
    await flushDaily(gameState({ guesses: [guess('A'), guess('B')] }));

    const dots = [...el.querySelectorAll('.dots i')].map((d) => d.className);
    expect(dots).toEqual(['miss', 'miss', '', '', '', '', '', '']);
    expect(el.querySelector('.dots')?.getAttribute('aria-label')).toBe('2 of 8 guesses used');
    expect(el.querySelector('input')?.getAttribute('placeholder')).toBe('Guess 3 of 8: type a name');
  });

  it('keeps the guess box live while a guess is sent, then moves focus to the result when that guess ends the game', async () => {
    await flushDaily(gameState({ maxGuesses: 2, guesses: [guess('A')] }));
    const box = el.querySelector('input')!;
    box.focus();

    store.guess(5);
    await fixture.whenStable();
    expect(box.disabled).toBe(false);
    expect(document.activeElement).toBe(box);

    http.expectOne('/api/scouting-report/7/guess').flush(
      gameState({ maxGuesses: 2, status: 'lost', guesses: [guess('A'), guess('B')], answer: { playerId: 9, name: 'Jayson Tatum' } }),
    );
    await fixture.whenStable();
    expect(el.querySelector('input')).toBeNull();
    expect(document.activeElement).toBe(el.querySelector('.result'));
  });

  it('leaves focus alone when a finished puzzle is only being opened', async () => {
    await flushDaily(gameState({ status: 'won', guesses: [guess('Jayson Tatum', true)], answer: { playerId: 9, name: 'Jayson Tatum' } }));

    expect(document.activeElement).not.toBe(el.querySelector('.result'));
  });

  it('offers practice from the archive before a daily guess and keeps mode changes disabled during a save', async () => {
    await flushDaily();
    expect(el.querySelector('.modes')).toBeNull();
    const practice = el.querySelector<HTMLButtonElement>('.practice button')!;
    expect(practice.textContent?.trim()).toBe('Practice round');
    expect(practice.disabled).toBe(false);
    store.busy.set(true); await fixture.whenStable();
    expect(practice.disabled).toBe(true);
    store.busy.set(false);
    store.state.set(gameState({ practice: true, puzzleId: 99, number: null, date: null }));
    await fixture.whenStable();
    expect(el.querySelector('.modes a')?.getAttribute('href')).toBe('/scouting-report');
    expect(el.querySelector('.practice')).toBeNull();
  });

  it('swaps the guess box for the answer when the game is won', async () => {
    await flushDaily(
      gameState({
        status: 'won',
        guesses: [guess('Jalen Brunson'), guess('Jayson Tatum', true)],
        answer: { playerId: 1, name: 'Jayson Tatum' },
        nextPuzzleAt: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    );

    expect(el.querySelector('input')).toBeNull();
    expect(el.querySelector('.result')?.classList.contains('won')).toBe(true);
    // A win comes up as a foil card; only a first-guess win is gold and stamped.
    expect(el.querySelector('.result')?.getAttribute('data-tier')).toBe('holo');
    expect(el.querySelector('.result')?.hasAttribute('data-stamp')).toBe(false);
    expect(el.querySelector('.who .kb-label')?.textContent).toBe('Solved in 2 guesses');
    expect(el.querySelector('.who strong')?.textContent).toBe('Jayson Tatum');
    expect(el.querySelector('.who .extra')?.textContent).toBe('Celtics');
    expect(el.querySelector('.count')?.textContent).toMatch(/Next puzzle in\s+0\d:\d\d:\d\d/);
    expect([...el.querySelectorAll('.dots i')].map((d) => d.className).slice(0, 3)).toEqual(['miss', 'hit', '']);
    expect([...el.querySelectorAll('.next .kb-btn')].map((b) => b.textContent?.trim())).toEqual(['Share', 'Practice round', 'Play Career Path →']);
  });

  it('turns a first-guess win into a gold card stamped First try', async () => {
    await flushDaily(gameState({ status: 'won', guesses: [guess('Jayson Tatum', true)], answer: { playerId: 1, name: 'Jayson Tatum' } }));

    expect(el.querySelector('.result')?.getAttribute('data-tier')).toBe('gold');
    expect(el.querySelector('.result')?.getAttribute('data-stamp')).toBe('First try');
    expect(el.querySelector('.who .kb-label')?.textContent).toBe('Solved on the first guess');
  });

  it('names the answer after a loss, and offers the way back from a practice round', async () => {
    await flushDaily(
      gameState({
        status: 'lost',
        practice: true,
        number: null,
        date: null,
        guesses: Array.from({ length: 8 }, (_, i) => guess(`Wrong ${i}`, false, null, i)),
        answer: { playerId: 1, name: 'Jayson Tatum' },
      }),
    );

    expect(el.querySelector('.meta .kb-label')?.textContent?.trim()).toBe('Practice round');
    expect(el.querySelector('.who .kb-label')?.textContent).toBe('The answer was');
    expect(el.querySelector('.result')?.classList.contains('won')).toBe(false);
    expect(el.querySelector('.result')?.hasAttribute('data-tier')).toBe(false);
    expect(el.querySelector('.next a')?.textContent).toBe("Today's puzzle");
  });

  it('explains when there is nothing to play', async () => {
    http.expectOne('/api/scouting-report/daily').flush({ error: 'There is no Scouting Report puzzle today.' }, { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();

    expect(el.querySelector('.state')?.textContent).toContain('There is no Scouting Report puzzle today.');
    expect(el.querySelector('.board')).toBeNull();
  });

  it('shows statistics for this game with a bar per number of guesses', async () => {
    await flushDaily();
    el.querySelector<HTMLButtonElement>('[aria-label="Statistics"]')!.click();
    http.expectOne('/api/me/stats').flush([
      { game: 'career-path', name: 'Career Path', maxGuesses: 6, played: 9, wins: 9, currentStreak: 9, bestStreak: 9, distribution: [9, 0, 0, 0, 0, 0] },
      { game: 'scouting-report', name: 'Scouting Report', maxGuesses: 8, played: 4, wins: 3, currentStreak: 2, bestStreak: 3, distribution: [0, 1, 2, 0, 0, 0, 0, 0] },
    ]);
    await fixture.whenStable();

    expect([...el.querySelectorAll('.stats dd')].map((d) => d.textContent)).toEqual(['4', '75%', '2', '3']);
    const bars = [...el.querySelectorAll<HTMLElement>('.bars i')];
    expect(bars.map((b) => b.textContent)).toEqual(['0', '1', '2', '0', '0', '0', '0', '0']);
    expect(bars[2].style.width).toBe('100%');
    expect(bars[1].style.width).toBe('50%');
    expect(el.querySelector('#shell-stats-title')?.closest('dialog')?.querySelector('a.all-stats')?.getAttribute('href')).toBe('/stats');
  });

  it('switches between leagues and keeps stats, archive and the guess box to the one on screen', async () => {
    // The host passes no leagues, so it has no switch.
    expect(el.querySelector('nav.leagues')).toBeNull();
    store.load('scouting-report', undefined, 'nfl');
    expect(http.expectOne('/api/scouting-report/daily').cancelled).toBe(true);
    http.expectOne('/api/scouting-report/daily?league=nfl').flush(gameState({ league: 'nfl', puzzleId: 70 }));
    await fixture.whenStable();

    el.querySelector<HTMLButtonElement>('[aria-label="Statistics"]')!.click();
    http.expectOne('/api/me/stats').flush([
      { game: 'scouting-report', league: 'nba', name: 'Scouting Report', maxGuesses: 8, played: 4, wins: 3, currentStreak: 2, bestStreak: 3, distribution: [0, 1, 2, 0, 0, 0, 0, 0] },
      { game: 'scouting-report', league: 'nfl', name: 'Scouting Report', maxGuesses: 8, played: 1, wins: 1, currentStreak: 1, bestStreak: 1, distribution: [1, 0, 0, 0, 0, 0, 0, 0] },
    ]);
    await fixture.whenStable();
    expect([...el.querySelectorAll('.stats dd')].map((d) => d.textContent)).toEqual(['1', '100%', '1', '1']);

    el.querySelector<HTMLButtonElement>('[aria-label="Past puzzles"]')!.click();
    http.expectOne('/api/scouting-report/archive?league=nfl').flush([]);
    await fixture.whenStable();

    (el.querySelector('input') as HTMLInputElement).value = 'pa';
    el.querySelector('input')!.dispatchEvent(new Event('input'));
    await new Promise((r) => setTimeout(r, 250));
    http.expectOne((r) => r.url === '/api/players/search' && r.params.get('league') === 'nfl').flush([]);
  });

  it('links every archive row to its explicit puzzle id, including the first row', async () => {
    await flushDaily();
    el.querySelector<HTMLButtonElement>('[aria-label="Past puzzles"]')!.click();
    http.expectOne('/api/scouting-report/archive').flush([
      { puzzleId: 7, number: 12, date: '2026-10-13', status: 'playing', guesses: 2 },
      { puzzleId: 6, number: 11, date: '2026-10-12', status: 'won', guesses: 4 },
      { puzzleId: 5, number: 10, date: '2026-10-11', status: 'lost', guesses: 8 },
      { puzzleId: 4, number: 9, date: '2026-10-10', status: 'new', guesses: 0 },
    ]);
    await fixture.whenStable();

    const rows = [...el.querySelectorAll<HTMLAnchorElement>('.archive a')];
    expect(rows.map((a) => a.getAttribute('href'))).toEqual([
      '/scouting-report/puzzle/7',
      '/scouting-report/puzzle/6',
      '/scouting-report/puzzle/5',
      '/scouting-report/puzzle/4',
    ]);
    expect(rows.map((a) => a.querySelector('em')?.textContent)).toEqual(['2 guessed', 'Solved in 4', 'Missed', 'Not played']);
  });

  describe('first visit', () => {
    const helpOpen = () => !!el.querySelector('dialog[aria-labelledby="shell-help-title"]')?.hasAttribute('open');
    beforeEach(() => localStorage.removeItem('knowball.helpSeen'));

    it("opens How to play once, on today's untouched puzzle", async () => {
      await flushDaily(gameState({ nextPuzzleAt: '2026-10-14T04:00:00Z' }));
      expect(helpOpen()).toBe(true);
      expect(JSON.parse(localStorage.getItem('knowball.helpSeen')!)).toEqual(['scouting-report']);
    });

    it('stays shut on a practice round, a past puzzle and a puzzle already begun', async () => {
      await flushDaily(gameState({ nextPuzzleAt: '2026-10-14T04:00:00Z', practice: true }));
      expect(helpOpen()).toBe(false);

      store.load('scouting-report');
      await flushDaily(gameState({ nextPuzzleAt: null }));
      expect(helpOpen()).toBe(false);

      store.load('scouting-report');
      await flushDaily(gameState({ nextPuzzleAt: '2026-10-14T04:00:00Z', guesses: [guess('A')] }));
      expect(helpOpen()).toBe(false);
      expect(localStorage.getItem('knowball.helpSeen')).toBeNull();
    });
  });
});

@Component({
  imports: [GameShell],
  providers: [GameStore],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `<app-game-shell name="Career Path" giveUp [hint]="hint()" [limitsMisses]="limitsMisses()"><p class="board">The board</p></app-game-shell>`,
})
class HelpHost {
  readonly hint = signal('Skip for a clue');
  readonly limitsMisses = signal(false);
}

describe('GameShell hints and give up', () => {
  let fixture: ComponentFixture<HelpHost>;
  let http: HttpTestingController;
  let store: GameStore;
  let el: HTMLElement;
  const giveUpDialog = () => el.querySelector<HTMLDialogElement>('dialog[aria-labelledby="shell-give-up-title"]')!;

  beforeEach(async () => {
    localStorage.setItem('knowball.helpSeen', JSON.stringify(['career-path']));
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    fixture = TestBed.createComponent(HelpHost);
    http = TestBed.inject(HttpTestingController);
    store = fixture.debugElement.children[0].injector.get(GameStore);
    el = fixture.nativeElement;
    store.load('career-path');
    await fixture.whenStable();
  });

  afterEach(() => {
    http.verify();
    localStorage.removeItem('knowball.helpSeen');
  });

  async function flush(state = gameState({ game: 'career-path', maxGuesses: 6 })) {
    http.expectOne('/api/career-path/daily').flush(state);
    await fixture.whenStable();
  }

  it('offers a hint that says what it costs and spends a guess on it, shown as a striped dot', async () => {
    await flush();
    const button = el.querySelector<HTMLButtonElement>('.assist .hint-btn')!;
    expect(button.textContent).toBe('Skip for a clue');
    expect(el.querySelector('.assist .cost')?.textContent).toBe('Uses a guess');

    button.click();
    const request = http.expectOne('/api/career-path/7/hint');
    expect(request.request.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
    request.flush(gameState({ game: 'career-path', maxGuesses: 6, guesses: [guess('', false, { hint: 'Position' }, 0)] }));
    await fixture.whenStable();

    expect([...el.querySelectorAll('.dots i')].map((d) => d.className)).toEqual(['hint', '', '', '', '', '']);
  });

  it('keeps the hint off the last guess and off a game with nothing left to open', async () => {
    await flush(gameState({ game: 'career-path', maxGuesses: 6, guesses: Array.from({ length: 5 }, (_, i) => guess(`W${i}`, false, null, i + 1)) }));
    expect(el.querySelector('.assist .hint-btn')).toBeNull();
    expect(el.querySelector('.assist .give-up')).not.toBeNull();

    store.load('career-path');
    await flush();
    fixture.componentInstance.hint.set('');
    await fixture.whenStable();
    expect(el.querySelector('.assist .hint-btn')).toBeNull();
  });

  it('says a hint costs a miss in a game that limits misses', async () => {
    fixture.componentInstance.limitsMisses.set(true);
    await flush(gameState({ game: 'career-path', maxGuesses: 4 }));
    expect(el.querySelector('.assist .cost')?.textContent).toBe('Costs a miss');
  });

  it('asks before giving up, then ends the round and names the answer as given up', async () => {
    await flush();
    el.querySelector<HTMLButtonElement>('.assist .give-up')!.click();
    await fixture.whenStable();
    expect(giveUpDialog().hasAttribute('open')).toBe(true);
    expect(giveUpDialog().textContent).toContain('ends your streak');

    // Keep playing closes it and sends nothing.
    giveUpDialog().querySelectorAll<HTMLButtonElement>('.confirm .kb-btn')[1].click();
    expect(giveUpDialog().hasAttribute('open')).toBe(false);
    http.expectNone('/api/career-path/7/give-up');

    el.querySelector<HTMLButtonElement>('.assist .give-up')!.click();
    giveUpDialog().querySelector<HTMLButtonElement>('.confirm .primary')!.click();
    http.expectOne({ method: 'POST', url: '/api/career-path/7/give-up' }).flush(
      gameState({ game: 'career-path', maxGuesses: 6, status: 'lost', gaveUp: true, answer: { playerId: 1, name: 'Jayson Tatum' } }),
    );
    await fixture.whenStable();

    expect(el.querySelector('.who .kb-label')?.textContent).toBe('Gave up · the answer was');
    expect(el.querySelector('.who strong')?.textContent).toBe('Jayson Tatum');
    expect(el.querySelector('.assist')).toBeNull();
  });

  it('tells a practice round that it never counts', async () => {
    await flush(gameState({ game: 'career-path', maxGuesses: 6, practice: true, number: null, date: null }));
    expect(giveUpDialog().textContent).toContain('Practice rounds never count');
  });
});
