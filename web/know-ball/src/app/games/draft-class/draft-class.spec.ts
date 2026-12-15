import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GuessRecord } from '../../core/game-api';
import { gameState } from '../../core/testing';
import { DraftAnswer, DraftFeedback, DraftMark, DraftClass, DraftPayload, lockedIds, markLine, moveTo, startingOrder, step, swap } from './draft-class';

// The 2003 class, shuffled: the real order is LeBron (1), Carmelo (3), Wade (5), Hinrich (7), West (18).
const names: Record<number, string> = { 1: 'LeBron James', 3: 'Carmelo Anthony', 5: 'Dwyane Wade', 7: 'Kirk Hinrich', 18: 'David West' };
const payload: DraftPayload = {
  year: 2003,
  players: [5, 18, 1, 7, 3].map((id) => ({ playerId: id, name: names[id], headshotUrl: null, position: 'G', college: id === 1 ? null : 'State' })),
};
const answer: DraftAnswer = {
  picks: [1, 3, 5, 7, 18].map((id) => ({ playerId: id, name: names[id], headshotUrl: null, pick: id, career: `${id} seasons` })),
};
const attempt = (order: number[], marks: DraftMark[], correct = false): GuessRecord<DraftFeedback> =>
  ({ playerId: 0, name: '', headshotUrl: null, correct, feedback: { order, marks } });

describe('Draft Class helpers', () => {
  it('starts from the latest try and locks the players it put in place', () => {
    const tries = [{ order: [5, 18, 1, 7, 3], marks: ['far', 'far', 'far', 'exact', 'far'] as DraftMark[] }];
    expect(startingOrder(payload, [])).toEqual([5, 18, 1, 7, 3]);
    expect(startingOrder(payload, tries)).toEqual([5, 18, 1, 7, 3]);
    expect([...lockedIds(tries)]).toEqual([7]);
    expect(markLine(tries[0])).toBe('○○○●○');
  });

  it('steps a player past locked places and stops at the ends', () => {
    const locked = new Set([7]);
    const order = [5, 18, 1, 7, 3];
    expect(step(order, 4, -1, locked)).toEqual([5, 18, 3, 7, 1]);
    expect(step(order, 0, -1, locked)).toBe(order);
    expect(step(order, 2, 1, locked)).toEqual([5, 18, 3, 7, 1]);
    expect(swap(order, 0, 4)).toEqual([3, 18, 1, 7, 5]);
  });

  it('drops a player into a place, shifting the others round the locked ones', () => {
    const locked = new Set([7]);
    const order = [5, 18, 1, 7, 3];
    expect(moveTo(order, 4, 0, locked)).toEqual([3, 5, 18, 7, 1]);
    expect(moveTo(order, 0, 2, locked)).toEqual([18, 1, 5, 7, 3]);
    expect(moveTo(order, 0, 3, locked)).toBe(order);
    expect(moveTo(order, 2, 2, locked)).toBe(order);
  });
});

describe('Draft Class', () => {
  let fixture: ComponentFixture<DraftClass>;
  let http: HttpTestingController;
  let el: HTMLElement;

  async function open(overrides = {}) {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
    fixture = TestBed.createComponent(DraftClass);
    http = TestBed.inject(HttpTestingController);
    el = fixture.nativeElement;
    await fixture.whenStable();
    http.expectOne('/api/draft-class/daily').flush(gameState({ game: 'draft-class', maxGuesses: 3, payload, ...overrides }));
    await fixture.whenStable();
  }

  const board = () => [...el.querySelectorAll('.slot .name b')].map((b) => b.textContent);
  /** A button's name as a screen reader gets it: its label, or its text without the parts hidden from it. */
  const nameOf = (b: HTMLElement) => {
    if (b.getAttribute('aria-label')) return b.getAttribute('aria-label')!;
    const copy = b.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
    return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
  };
  const button = (label: string) => [...el.querySelectorAll<HTMLButtonElement>('button')].find((b) => nameOf(b).startsWith(label))!;

  afterEach(() => http.verify());

  it('shows the class and its five players with no guess box', async () => {
    await open();

    expect(el.querySelector('.plaque b')?.textContent).toBe('Class of 2003');
    expect(board()).toEqual(['Dwyane Wade', 'David West', 'LeBron James', 'Kirk Hinrich', 'Carmelo Anthony']);
    expect([...el.querySelectorAll('.slot .name small')].map((s) => s.textContent)).toEqual(['G · State', 'G · State', 'G', 'G · State', 'G · State']);
    expect(el.querySelector('input')).toBeNull();
    expect(el.querySelector('.submit')?.textContent?.trim()).toBe('Lock in order · try 1 of 3');
    expect(el.querySelector('.kb-dots')?.getAttribute('aria-label')).toBe('0 of 3 tries used');
  });

  it('pins each player\'s first team to his headshot, falling back to its letters', async () => {
    const teams = { ...payload, players: payload.players.map((p) => ({ ...p, team: { name: 'Cleveland Cavaliers', abbreviation: 'CLE', logoUrl: p.playerId === 1 ? null : 'https://logos/cle.svg' } })) };
    await open({ payload: teams });

    expect(el.querySelectorAll('.slot .face app-avatar').length).toBe(5);
    expect(el.querySelectorAll('.slot .team img').length).toBe(4);
    expect(el.querySelector('.slot .team.badge')?.textContent?.trim()).toBe('CLE');
    // Named by what it shows, with the slot before it and the team after it; the badge itself is hidden from it.
    expect(nameOf(button('1st: Dwyane Wade'))).toMatch(/^1st: Dwyane Wade.*G · State, Cleveland Cavaliers$/);

    el.querySelector<HTMLImageElement>('.slot .team img')!.dispatchEvent(new Event('error'));
    await fixture.whenStable();
    expect(el.querySelectorAll('.slot .team img').length).toBe(0);
    expect(el.querySelectorAll('.slot .team.badge').length).toBe(5);
  });

  it('swaps two players by tapping one then the other, and moves one with its arrows', async () => {
    await open();

    button('1st: Dwyane Wade').click();
    await fixture.whenStable();
    expect(el.querySelector('.slot.selected .name b')?.textContent).toBe('Dwyane Wade');
    button('3rd: LeBron James').click();
    await fixture.whenStable();
    expect(board()).toEqual(['LeBron James', 'David West', 'Dwyane Wade', 'Kirk Hinrich', 'Carmelo Anthony']);
    expect(el.querySelector('[role="status"].visually-hidden')?.textContent).toBe('Dwyane Wade moved to 3rd');

    button('Move Carmelo Anthony earlier').click();
    await fixture.whenStable();
    expect(board()).toEqual(['LeBron James', 'David West', 'Dwyane Wade', 'Carmelo Anthony', 'Kirk Hinrich']);
    expect(button('Move LeBron James earlier').disabled).toBe(true);
  });

  it('drags a player to a new place with the mouse, and a click without moving still selects', async () => {
    await open();
    const slots = [...el.querySelectorAll<HTMLElement>('.slot')];
    slots.forEach((slot, k) => (slot.getBoundingClientRect = () => ({ top: k * 60, bottom: k * 60 + 56, left: 0, right: 300, height: 56, width: 300, x: 0, y: k * 60, toJSON: () => ({}) })));
    const pointer = (type: string, y: number, target: EventTarget = document) =>
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, pointerType: 'mouse', clientX: 100, clientY: y }));

    const wade = button('1st: Dwyane Wade');
    pointer('pointerdown', 20, wade);
    pointer('pointermove', 80);
    pointer('pointermove', 150);
    await fixture.whenStable();
    expect(el.querySelector('.slot.dragging .name b')?.textContent).toBe('Dwyane Wade');
    expect(el.querySelector('.slot.drop .name b')?.textContent).toBe('LeBron James');
    pointer('pointerup', 150);
    wade.click();
    await fixture.whenStable();
    expect(board()).toEqual(['David West', 'LeBron James', 'Dwyane Wade', 'Kirk Hinrich', 'Carmelo Anthony']);
    expect(el.querySelector('.slot.dragging')).toBeNull();
    expect(el.querySelector('.slot.selected')).toBeNull();
    expect(el.querySelector('[role="status"].visually-hidden')?.textContent).toBe('Dwyane Wade moved to 3rd');

    await new Promise((r) => setTimeout(r));
    pointer('pointerdown', 20, button('1st: David West'));
    pointer('pointerup', 20);
    button('1st: David West').click();
    await fixture.whenStable();
    expect(el.querySelector('.slot.selected .name b')?.textContent).toBe('David West');
  });

  it('sends the order and shows the marks, locking the players in place', async () => {
    await open();
    button('Lock in order').click();
    const sent = http.expectOne('/api/draft-class/7/order');
    expect(sent.request.body.order).toEqual([5, 18, 1, 7, 3]);
    sent.flush(gameState({ game: 'draft-class', maxGuesses: 3, payload, guesses: [attempt([5, 18, 1, 7, 3], ['far', 'far', 'far', 'exact', 'far'])] }));
    await fixture.whenStable();

    expect(el.querySelectorAll('.slot.locked').length).toBe(1);
    expect(el.querySelector('.slot.locked .name b')?.textContent).toBe('Kirk Hinrich');
    expect([...el.querySelectorAll('.slot .mark')].map((m) => m.getAttribute('title'))).toEqual(['further off', 'further off', 'further off', 'in place', 'further off']);
    expect(el.querySelector('.tries .dots')?.getAttribute('aria-label')).toBe('1 in place, 0 one off, 4 further off');
    // The same order again cannot be sent.
    expect(button('You tried this order').disabled).toBe(true);
    expect(el.querySelector('.kb-dots')?.getAttribute('aria-label')).toBe('1 of 3 tries used');
  });

  it('reveals the picks and careers once the game is over', async () => {
    await open({
      status: 'won', answer,
      guesses: [attempt([3, 1, 5, 7, 18], ['near', 'near', 'exact', 'exact', 'exact']), attempt([1, 3, 5, 7, 18], ['exact', 'exact', 'exact', 'exact', 'exact'], true)],
    });

    expect([...el.querySelectorAll('.reveal .pick b')].map((b) => b.textContent)).toEqual(['1', '3', '5', '7', '18']);
    expect(el.querySelector('.reveal .name small')?.textContent).toBe('1 seasons');
    expect(el.querySelector('.kb-result-who .kb-label')?.textContent).toBe('In order in 2 tries');
    expect(el.querySelector('.kb-result-who strong')?.textContent).toBe('Class of 2003');
    expect(el.querySelector('.kb-result-detail')?.textContent).toBe('NBA · picks 1 to 18');
    expect(el.querySelectorAll('.reveal li.right').length).toBe(5);
    expect([...el.querySelectorAll('.tries .dots')].map((d) => d.getAttribute('aria-label'))).toEqual(['3 in place, 2 one off, 0 further off', '5 in place, 0 one off, 0 further off']);
    expect(el.querySelectorAll('.tries .mark.near').length).toBe(2);
    expect(el.querySelector('.slot')).toBeNull();
  });
});
