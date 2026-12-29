import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GuessRecord } from '../../core/game-api';
import { gameState, guess } from '../../core/testing';
import { TrophyClues, TrophyPayload, TrophyRoom, shelf } from './trophy-room';

const payload: TrophyPayload = {
  season: 2022,
  trophies: [
    { award: 'MVP', short: 'MVP', name: 'Most Valuable Player' },
    { award: 'DPOY', short: 'DPOY', name: 'Defensive Player of the Year' },
    { award: 'ROY', short: 'ROY', name: 'Rookie of the Year' },
    { award: 'MIP', short: 'MIP', name: 'Most Improved Player' },
    { award: 'ClutchPOY', short: 'Clutch', name: 'Clutch Player of the Year' },
  ],
};
const none: TrophyClues = { open: 0, hints: payload.trophies.map(() => ({})) };
const team = { city: 'Philadelphia', name: '76ers', abbreviation: 'PHI', logoUrl: null };
const winner = (name: string, slots: number[], id = 100): GuessRecord => guess(name, true, { slots, team: { ...team, logoUrl: 'https://logos/PHI.svg' } }, id);
const answer = {
  winners: ['Joel Embiid', 'Jaren Jackson Jr.', 'Paolo Banchero', "De'Aaron Fox", "De'Aaron Fox"].map((name, i) => ({ playerId: 100 + i, name, headshotUrl: `https://heads/${i}.png`, team: { ...team, logoUrl: 'https://logos/PHI.svg' } })),
};

describe('Trophy Room', () => {
  let fixture: ComponentFixture<TrophyRoom>;
  let http: HttpTestingController;
  let el: HTMLElement;

  async function open(overrides = {}) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    fixture = TestBed.createComponent(TrophyRoom);
    http = TestBed.inject(HttpTestingController);
    el = fixture.nativeElement;
    await fixture.whenStable();
    http.expectOne('/api/trophy-room/daily').flush(gameState({ game: 'trophy-room', maxGuesses: 4, payload, clues: none, ...overrides }));
    await fixture.whenStable();
  }

  const labels = () => [...el.querySelectorAll('.trophy .label b')].map((b) => b.textContent?.trim());
  const plates = () => [...el.querySelectorAll('.trophy .plate')].map((p) => (p.querySelector('b') ?? p).textContent?.trim());

  afterEach(() => http.verify());

  it('shows the season and an empty plate under every trophy', async () => {
    await open();

    expect(el.querySelector('.banner b')?.textContent).toBe('2022–23 NBA awards');
    expect(labels()).toEqual(['MVP', 'DPOY', 'ROY', 'MIP', 'Clutch']);
    expect(plates()).toEqual(Array(5).fill('Name the winner'));
    expect(el.querySelector('.count')?.textContent).toBe('0 of 5 on the shelf');
    expect(el.querySelector('.next-hint')?.textContent).toBe("Next miss shows each winner's team.");
    expect(el.querySelectorAll('.hints').length).toBe(0);
  });

  it('puts one name on every trophy he won and shows the hints a miss opened', async () => {
    const clues: TrophyClues = { open: 1, hints: [{ team: { ...team, logoUrl: 'https://logos/PHI.svg' } }, {}, {}, {}, {}] };
    await open({ guesses: [winner("De'Aaron Fox", [3, 4]), guess('Jamal Murray', false, null, 7)], clues });

    expect(plates().slice(3)).toEqual(["De'Aaron Fox", "De'Aaron Fox"]);
    expect(el.querySelectorAll('.trophy.found').length).toBe(2);
    expect(el.querySelector('.count')?.textContent).toBe('2 of 5 on the shelf');
    expect(el.querySelector('.hints')?.textContent).toContain('Philadelphia 76ers');
    // The team hint puts the club's logo in the empty trophy's frame; named winners show a face.
    expect(el.querySelector('.trophy:not(.found) .face.clue img')?.getAttribute('src')).toBe('https://logos/PHI.svg');
    expect(el.querySelector('.note')?.textContent).toContain('Jamal Murray won nothing on this shelf · miss · team hint open');
    expect(el.querySelector('.next-hint')?.textContent).toBe("Next miss shows each winner's position.");
    expect([...el.querySelectorAll('.misses s')].map((s) => s.textContent)).toEqual(['Jamal Murray']);
  });

  it('keeps the dot at the end of a stat, so a wrapped line never starts with one', async () => {
    const clues: TrophyClues = { open: 3, hints: payload.trophies.map(() => ({ team, position: 'C', line: '33.1 pts · 10.2 reb · 4.2 ast' })) };
    await open({ clues, guesses: ['A', 'BB', 'CCC'].map((n, i) => guess(n, false, null, i)) });

    const parts = [...el.querySelector('.part')!.parentElement!.querySelectorAll('.part')];
    expect(parts.map((p) => p.textContent)).toEqual(['33.1 pts ·', '10.2 reb ·', '4.2 ast']);
  });

  it('fills the empty plates in red after a loss', async () => {
    const misses = ['A', 'BB', 'CCC', 'DDDD'].map((n, i) => guess(n, false, null, i));
    const clues: TrophyClues = { open: 3, hints: payload.trophies.map(() => ({ team, position: 'C', line: '33.1 pts · 10.2 reb · 4.2 ast' })) };
    await open({ status: 'lost', guesses: [winner('Joel Embiid', [0]), ...misses], answer, clues });

    expect(el.querySelectorAll('.trophy.found').length).toBe(1);
    expect(el.querySelectorAll('.trophy.missed').length).toBe(4);
    expect(plates()[2]).toContain('Paolo Banchero');
    expect(el.querySelector('.kb-result-who .kb-label')?.textContent).toBe('Out of misses');
    expect(el.querySelector('.kb-result-who strong')?.textContent).toBe('2022–23 NBA awards');
    // Headshots on the shelf, and the MVP's on the result card.
    expect(el.querySelectorAll('.trophy .face .head img').length).toBe(4); // the named one's guess carried no headshot
    expect(el.querySelectorAll('.trophy .face .badge img').length).toBe(5);
    expect(el.querySelector('.result app-avatar img')?.getAttribute('src')).toBe('https://heads/0.png');
  });

  it('labels a baseball award by league and names a one-year season', () => {
    const mlb: TrophyPayload = { season: 2012, trophies: [{ award: 'MVP', short: 'MVP', name: 'Most Valuable Player', group: 'AL' }] };
    const spots = shelf(mlb, null, [], null);
    expect(spots[0]).toEqual({ index: 0, trophy: mlb.trophies[0], hint: {}, winner: null, missed: false, team: null });
  });
});
