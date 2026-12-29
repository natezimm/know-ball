import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GuessRecord } from '../../core/game-api';
import { gameState, guess } from '../../core/testing';
import { LockerAnswer, LockerPayload, WrongLocker, lockerRooms, shareMarks } from './wrong-locker';

// Room n has players n*10+1 to n*10+4; the odd one out is always the second, n*10+2.
const payload: LockerPayload = {
  rounds: [0, 1, 2, 3, 4].map((n) => ({ players: [1, 2, 3, 4].map((i) => ({ id: n * 10 + i, name: `Player ${n * 10 + i}`, headshotUrl: null })) })),
};
const answer: LockerAnswer = {
  rounds: payload.rounds.map((r, n) => ({ odd: r.players[1], link: `All three went to School ${n}.` })),
};
const right = (n: number): GuessRecord => guess(`Player ${n * 10 + 2}`, true, { round: n, link: `All three went to School ${n}.` }, n * 10 + 2);
const wrong = (n: number, i: number): GuessRecord => guess(`Player ${n * 10 + i}`, false, { round: n, hint: 'Three of them went to the same school.' }, n * 10 + i);

describe('lockerRooms', () => {
  it('marks found rooms, wrong taps and the latest hint', () => {
    const rooms = lockerRooms(payload, [wrong(0, 1), right(0), wrong(1, 3)], null);

    expect(rooms[0]).toEqual(expect.objectContaining({ found: true, link: 'All three went to School 0.' }));
    expect(rooms[0].odd?.id).toBe(2);
    expect([...rooms[0].wrong]).toEqual([1]);
    expect(rooms[1]).toEqual(expect.objectContaining({ found: false, odd: null, link: null, hint: 'Three of them went to the same school.' }));
    expect(shareMarks(rooms)).toBe('◐ ○ ○ ○ ○');
  });

  it('fills in every room from the answer once the game is over', () => {
    const rooms = lockerRooms(payload, [right(0), wrong(1, 1), wrong(1, 3), wrong(1, 4)], answer);

    expect(rooms.map((r) => r.odd?.id)).toEqual([2, 12, 22, 32, 42]);
    expect(rooms.map((r) => r.found)).toEqual([true, false, false, false, false]);
    expect(rooms[4].link).toBe('All three went to School 4.');
  });
});

describe('Wrong Locker', () => {
  let fixture: ComponentFixture<WrongLocker>;
  let http: HttpTestingController;
  let el: HTMLElement;

  async function open(overrides = {}) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    fixture = TestBed.createComponent(WrongLocker);
    http = TestBed.inject(HttpTestingController);
    el = fixture.nativeElement;
    await fixture.whenStable();
    http.expectOne('/api/wrong-locker/daily').flush(gameState({ game: 'wrong-locker', maxGuesses: 3, payload, ...overrides }));
    await fixture.whenStable();
  }

  const lockers = () => [...el.querySelectorAll<HTMLButtonElement>('.locker')];

  afterEach(() => http.verify());

  it('shows the first room as four lockers to tap, with no guess box', async () => {
    await open();

    expect(el.querySelector('.sign .kb-label')?.textContent).toBe('Room 1 of 5');
    expect(lockers().map((b) => b.querySelector('.plate')?.textContent)).toEqual(['Player 1', 'Player 2', 'Player 3', 'Player 4']);
    expect(el.querySelector('input')).toBeNull();
    expect(el.querySelector('.cleared')).toBeNull();
  });

  it('counts rooms in a win, since no names are typed', async () => {
    await open({ status: 'won', guesses: [wrong(0, 1), ...[0, 1, 2, 3, 4].map(right)], answer });

    expect(el.querySelector('.kb-result-who .kb-label')?.textContent).toBe('Every room, 1 miss');
  });

  it('sends a tap as a guess', async () => {
    await open();

    lockers()[1].click();
    const req = http.expectOne('/api/wrong-locker/7/guess');
    expect(req.request.body.playerId).toBe(2);
    req.flush(gameState({ game: 'wrong-locker', maxGuesses: 3, payload, guesses: [right(0)] }));
    await fixture.whenStable();

    expect(el.querySelector('.sign .kb-label')?.textContent).toBe('Room 2 of 5');
    expect(el.querySelector('.cleared li')?.textContent).toContain('All three went to School 0.');
  });

  it('greys out a wrong tap and gives the hint', async () => {
    await open({ guesses: [right(0), wrong(1, 1)] });

    expect(lockers()[0].disabled).toBe(true);
    expect(lockers()[0].classList).toContain('wrong');
    expect(el.querySelector('.note')?.textContent).toContain('Three of them went to the same school.');
    expect([...el.querySelectorAll('.dots i')].map((i) => i.className)).toEqual(['miss', '', '']);
  });

  it('says the hint of a wrong tap at the top as well, where a small phone can see it', async () => {
    await open({ guesses: [right(0)] });

    lockers()[0].click();
    http.expectOne('/api/wrong-locker/7/guess').flush(gameState({ game: 'wrong-locker', maxGuesses: 3, payload, guesses: [right(0), wrong(1, 1)] }));
    await fixture.whenStable();

    expect(el.querySelector('.kb-toast')?.textContent).toBe('Not Player 11. Three of them went to the same school.');
  });

  it('shows the three who belonged as headshots, and a team link with its logo', async () => {
    const team = guess('Player 2', true, { round: 0, link: 'All three played for the 2015-16 Golden State Warriors.', logo: 'https://logos/GSW.svg' }, 2);
    await open({ guesses: [team] });

    const row = el.querySelector('.cleared li')!;
    expect([...row.querySelectorAll('.three app-avatar')].map((a) => a.getAttribute('title'))).toEqual(['Player 1', 'Player 3', 'Player 4']);
    expect(row.querySelector('.logo img')?.getAttribute('src')).toBe('https://logos/GSW.svg');
    expect(lockers()[0].querySelector('app-avatar')).not.toBeNull();
  });

  it("falls back to the team's initials, not the link sentence's, when a logo will not load", async () => {
    const team = guess('Player 2', true, { round: 0, link: 'All three played for the 2015–16 Golden State Warriors.', logo: 'https://logos/GSW.svg' }, 2);
    await open({ guesses: [team] });

    el.querySelector('.cleared .logo img')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();

    expect(el.querySelector('.cleared .logo span')?.textContent).toBe('GS');
  });

  it('lists every room with its link after a loss', async () => {
    await open({ status: 'lost', guesses: [right(0), wrong(1, 1), wrong(1, 3), wrong(1, 4)], answer });

    expect(el.querySelector('.room')).toBeNull();
    expect(el.querySelectorAll('.cleared li').length).toBe(5);
    expect(el.querySelectorAll('.cleared li.missed').length).toBe(4);
    expect(el.querySelector('.kb-result-detail')?.textContent).toBe('1 of 5 rooms cleared');
    // No one player stands for the day, so the result card has no picture, rather than a lettered stand-in.
    expect(el.querySelector('.kb-result app-avatar')).toBeNull();
    expect(el.querySelector('.kb-result')?.classList).toContain('bare');
  });
});
