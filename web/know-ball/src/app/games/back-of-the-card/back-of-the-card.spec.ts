import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GameStore } from '../../core/game-store';
import { gameState, guess } from '../../core/testing';
import { BackOfTheCard, CardClues, CardSeason, cardTable, figure, seasonLabel } from './back-of-the-card';

const seasons: CardSeason[] = [
  { season: 2007, games: 80, points: 20.3, rebounds: 4.4, assists: 2.4 },
  { season: 2013, games: 81, points: 32, rebounds: 7.4, assists: 5.5 },
  { season: 2019, games: 60, points: 26, rebounds: 7, assists: 5 },
];
const payload = { seasons, career: { seasons: 3, games: 1221, points: 26.1, rebounds: 6.3, assists: 4.3 } };
const labels = ['Teams', 'Position', 'Awards', 'Draft'];

/** The clues the API sends after this many misses. */
function clues(open: number): CardClues {
  return {
    steps: labels.map((label, i) => ({ label, open: i < open })),
    ...(open > 0 && { teams: ['SEA', 'OKC', 'GSW/MIA'] }),
    ...(open > 1 && { position: 'F-G', height: '6′11″' }),
    ...(open > 2 && { stamps: ['ROY', 'MVP', null] }),
    ...(open > 3 && { drafted: '2007, pick 2', origin: { label: 'College', value: 'Texas' } }),
  };
}

describe('Back of the Card', () => {
  let fixture: ComponentFixture<BackOfTheCard>;
  let http: HttpTestingController;
  let el: HTMLElement;

  async function open(overrides = {}) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    fixture = TestBed.createComponent(BackOfTheCard);
    http = TestBed.inject(HttpTestingController);
    el = fixture.nativeElement;
    await fixture.whenStable();
    http.expectOne('/api/back-of-the-card/daily').flush(gameState({ game: 'back-of-the-card', payload, clues: clues(0), ...overrides }));
    await fixture.whenStable();
  }

  const cells = (column: number) => [...el.querySelectorAll('tbody tr')].map((r) => r.children[column].textContent?.trim());

  afterEach(() => http.verify());

  it('prints every season with the name, clubs and bio covered', async () => {
    await open();

    expect(cells(0)).toEqual(['07–08', '13–14', '19–20']);
    expect(cells(3)).toEqual(['20.3', '32.0', '26.0']);
    expect(el.querySelectorAll('tbody .club .redact').length).toBe(3);
    expect(el.querySelector('.strip .redact')).not.toBeNull();
    expect(el.querySelector('tfoot')?.textContent).toContain('1,221');
    expect(el.querySelector('.fact.locked')?.textContent).toBe('Draft and college: 4 misses away');
    expect([...el.querySelectorAll('.ladder li')].map((li) => li.classList.contains('open'))).toEqual([false, false, false, false]);
  });

  it('prints a short form of the longer stamps beside the full name, for narrow phones', async () => {
    await open({ clues: { ...clues(3), stamps: ['All-Star', 'MVP', null] } });

    const [allStar, mvp] = [...el.querySelectorAll('tbody .stamp')];
    expect(allStar.querySelector('.long')?.textContent).toBe('All-Star');
    expect(allStar.querySelector('.short')?.textContent).toBe('AS');
    expect(allStar.querySelector('.short')?.getAttribute('aria-hidden')).toBe('true');
    expect(mvp.textContent).toBe('MVP');
  });

  it('shows each part of the card the misses have uncovered', async () => {
    await open({ clues: clues(3), guesses: [guess('Nikola Jokić', false, null, 1), guess('Jayson Tatum', false, null, 2), guess('Jalen Brunson', false, null, 3)] });

    expect([...el.querySelectorAll('tbody .club b')].map((b) => b.textContent)).toEqual(['SEA', 'OKC', 'GSW/MIA']);
    expect([...el.querySelectorAll('tbody .club')].map((c) => c.querySelector('.stamp')?.textContent ?? null)).toEqual(['ROY', 'MVP', null]);
    expect(el.querySelector('.fact.locked')?.textContent).toBe('Draft and college: 1 miss away');
    expect(el.querySelector('.bio')?.textContent).toContain('F-G');
    expect(el.querySelector('.bio')?.textContent).toContain('6′11″');
    expect(el.querySelector('.fact.locked')).not.toBeNull();
    expect([...el.querySelectorAll('.ladder li')].map((li) => li.classList.contains('open'))).toEqual([true, true, true, false]);
    expect(el.querySelector('.ladder .next')?.textContent).toContain('Draft');
    expect([...el.querySelectorAll('.misses s')].map((s) => s.textContent)).toEqual(['Jalen Brunson', 'Jayson Tatum', 'Nikola Jokić']);
  });

  it('names the player on the card once the game is over', async () => {
    await open({
      status: 'won', clues: clues(4), guesses: [guess('Kevin Durant', true)],
      answer: { playerId: 1, name: 'Kevin Durant', headshotUrl: null },
    });

    expect(el.querySelector('.ask')?.textContent).toBe("Kevin Durant's card");
    expect(el.querySelector('.strip .name')?.textContent).toBe('Kevin Durant');
    expect(el.querySelector('.fact')?.textContent).toContain('Texas');
    expect(el.querySelector('.kb-result-detail')?.textContent).toBe('F-G · 6′11″ · Drafted 2007, pick 2 · Texas');
  });

  it('heads games GP on a hockey card, where G is goals', async () => {
    const columns = ['G', 'A', 'PTS', '+/-'].map((label) => ({ label, decimals: 0 }));
    const line = { games: 80, values: [43, 47, 90, 44] };
    await open({ payload: { columns, seasons: [{ season: 1982, ...line }], career: { seasons: 1, ...line }, splitYears: true } });

    expect([...el.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['Year', 'Club', 'GP', 'G', 'A', 'PTS', '+/-']);
  });

  it('says Undrafted once, not Drafted Undrafted', async () => {
    await open({
      status: 'won', clues: { ...clues(4), drafted: 'Undrafted' }, guesses: [guess('Ben Wallace', true)],
      answer: { playerId: 1, name: 'Ben Wallace', headshotUrl: null },
    });

    expect(el.querySelector('.kb-result-detail')?.textContent).toBe('F-G · 6′11″ · Undrafted · Texas');
  });

  it('labels a season across the century', () => {
    expect(seasonLabel(1999)).toBe('99–00');
    expect(seasonLabel(2005)).toBe('05–06');
  });

  it('says beside the guess box what a miss put on the card', async () => {
    await open();
    const store = fixture.debugElement.injector.get(GameStore);

    store.guess(3);
    http.expectOne('/api/back-of-the-card/7/guess').flush(gameState({ game: 'back-of-the-card', payload, clues: clues(1), guesses: [guess('Jeff Green')] }));
    await fixture.whenStable();

    expect(el.querySelector('.kb-toast')?.textContent).toBe('Not Jeff Green. Now on the card: Teams.');
  });
});

describe('figure', () => {
  it('prints an ERA with its two places and a .400 hitter without the zero', () => {
    expect(figure(2.1, 2)).toBe('2.10');
    expect(figure(0.4, 3)).toBe('.400');
    expect(figure(1, 3)).toBe('1.000');
  });
});

describe('cardTable', () => {
  it('prints a football card by year, with its own columns and decimals', () => {
    const table = cardTable({
      columns: [{ label: 'Cmp%', decimals: 1 }, { label: 'Yds', decimals: 0 }, { label: 'TD', decimals: 0 }, { label: 'Int', decimals: 0 }],
      seasons: [{ season: 2018, games: 16, values: [66, 5097, 50, 12] }],
      career: { seasons: 1, games: 16, values: [66, 5097, 50, 12] },
    });

    expect(table.headings).toEqual(['Cmp%', 'Yds', 'TD', 'Int']);
    expect(table.seasons[0]).toEqual({ season: 2018, label: '2018', games: 16, cells: ['66.0', '5,097', '50', '12'] });
    expect(table.career.cells).toEqual(['66.0', '5,097', '50', '12']);
  });

  it('prints a baseball card by year, with a batting average after no leading zero', () => {
    const table = cardTable({
      columns: [{ label: 'H', decimals: 0 }, { label: 'HR', decimals: 0 }, { label: 'RBI', decimals: 0 }, { label: 'AVG', decimals: 3 }],
      seasons: [{ season: 2021, games: 155, values: [180, 45, 120, 0.31] }],
      career: { seasons: 1, games: 155, values: [180, 45, 120, 0.31] },
    });
    expect(table.seasons[0]).toEqual({ season: 2021, label: '2021', games: 155, cells: ['180', '45', '120', '.310'] });
  });

  it('prints a hockey card by two-year season, with a save percentage the way a card prints it', () => {
    const table = cardTable({
      columns: [{ label: 'W', decimals: 0 }, { label: 'GAA', decimals: 2 }, { label: 'Sv%', decimals: 3 }, { label: 'SO', decimals: 0 }],
      splitYears: true,
      seasons: [{ season: 2023, games: 60, values: [35, 2.5, 0.912, 4] }],
      career: { seasons: 1, games: 60, values: [35, 2.5, 0.912, 4] },
    });

    expect(table.seasons[0]).toEqual({ season: 2023, label: '23–24', games: 60, cells: ['35', '2.50', '.912', '4'] });
    expect(table.career.cells).toEqual(['35', '2.50', '.912', '4']);
  });

  it('prints a basketball card by season, per game', () => {
    const table = cardTable(payload);
    expect(table.headings).toEqual(['Pts', 'Reb', 'Ast']);
    expect(table.seasons.map((s) => s.label)).toEqual(['07–08', '13–14', '19–20']);
    expect(table.career.cells).toEqual(['26.1', '6.3', '4.3']);
  });
});
