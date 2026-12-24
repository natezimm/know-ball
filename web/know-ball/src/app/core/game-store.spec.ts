import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { GameStore } from './game-store';
import { gameState, guess } from './testing';

describe('GameStore', () => {
  let store: GameStore;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), GameStore] });
    store = TestBed.inject(GameStore);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it("loads today's puzzle", () => {
    store.load('career-path');
    expect(store.phase()).toBe('loading');

    http.expectOne('/api/career-path/daily').flush(gameState({ game: 'career-path' }));

    expect(store.phase()).toBe('ready');
    expect(store.state()?.puzzleId).toBe(7);
    expect(store.over()).toBe(false);
  });

  it("loads a league's daily and keeps practice and retries in that league", () => {
    store.load('career-path', undefined, 'nfl');
    expect(store.league()).toBe('nfl');
    http.expectOne('/api/career-path/daily?league=nfl').flush('boom', { status: 500, statusText: 'Server Error' });
    store.retry();
    http.expectOne('/api/career-path/daily?league=nfl').flush(gameState({ game: 'career-path', league: 'nfl' }));

    store.practice(() => {});
    http.expectOne({ method: 'POST', url: '/api/career-path/practice?league=nfl' }).flush(gameState({ game: 'career-path', league: 'nfl', practice: true }));
    expect(store.state()?.practice).toBe(true);
  });

  it('takes the league of a past puzzle from the puzzle', () => {
    store.load('scouting-report', 41);
    http.expectOne('/api/scouting-report/puzzles/41').flush(gameState({ puzzleId: 41, league: 'nfl' }));
    expect(store.league()).toBe('nfl');
  });

  it('loads a past puzzle by id', () => {
    store.load('scouting-report', 41);

    http.expectOne('/api/scouting-report/puzzles/41').flush(gameState({ puzzleId: 41 }));

    expect(store.state()?.puzzleId).toBe(41);
    expect(store.forToday()).toBe(false);
  });

  it('says why when there is no puzzle, and tells that apart from a failure', () => {
    store.load('career-path');
    http.expectOne('/api/career-path/daily').flush({ error: "There is no Career Path puzzle today." }, { status: 404, statusText: 'Not Found' });

    expect(store.phase()).toBe('unavailable');
    expect(store.reason()).toBe("There is no Career Path puzzle today.");
    expect(store.forToday()).toBe(true);

    store.load('career-path');
    http.expectOne('/api/career-path/daily').flush('boom', { status: 500, statusText: 'Server Error' });
    expect(store.phase()).toBe('error');

    store.retry();
    http.expectOne('/api/career-path/daily').flush(gameState({ game: 'career-path' }));
    expect(store.phase()).toBe('ready');
  });

  it('sends a guess and takes the judged puzzle back', () => {
    store.load('scouting-report');
    http.expectOne('/api/scouting-report/daily').flush(gameState());

    store.guess(30);
    expect(store.busy()).toBe(true);
    store.guess(31); // ignored while the first is in flight

    const request = http.expectOne('/api/scouting-report/7/guess');
    expect(request.request.body).toEqual({ playerId: 30, requestId: expect.any(String) });
    request.flush(gameState({ guesses: [guess('Jalen Brunson'), guess('Jayson Tatum', true)], status: 'won', answer: { playerId: 1, name: 'Jayson Tatum' } }));

    expect(store.busy()).toBe(false);
    expect(store.over()).toBe(true);
    expect(store.misses()).toBe(1);

    store.guess(32); // the game is over
    http.expectNone('/api/scouting-report/7/guess');
  });

  it("shows the server's reason when a guess is refused, and keeps the game", () => {
    store.load('scouting-report');
    http.expectOne('/api/scouting-report/daily').flush(gameState());

    store.guess(30);
    http.expectOne('/api/scouting-report/7/guess').flush({ error: 'You already guessed Jalen Brunson.' }, { status: 400, statusText: 'Bad Request' });

    expect(store.notice()).toBe('You already guessed Jalen Brunson.');
    expect(store.phase()).toBe('ready');
    expect(store.busy()).toBe(false);
  });

  it('starts a practice round and does not fetch it again when the page moves to its address', () => {
    store.load('career-path');
    http.expectOne('/api/career-path/daily').flush(gameState({ game: 'career-path', status: 'won' }));

    let movedTo = 0;
    store.practice((id) => (movedTo = id));
    http.expectOne('/api/career-path/practice').flush(gameState({ game: 'career-path', puzzleId: 90, practice: true, number: null, date: null }));

    expect(movedTo).toBe(90);
    expect(store.state()?.practice).toBe(true);

    store.load('career-path', 90);
    http.expectNone('/api/career-path/puzzles/90');
  });
  it('restores a committed winning guess after a lost response', () => {
    store.load('scouting-report');
    http.expectOne('/api/scouting-report/daily').flush(gameState());
    store.guess(30);
    http.expectOne('/api/scouting-report/7/guess').error(new ProgressEvent('error'));
    expect(store.busy()).toBe(true);
    http.expectOne('/api/scouting-report/puzzles/7').flush(gameState({ status: 'won', guesses: [guess('Jalen Brunson', true)] }));
    expect(store.over()).toBe(true);
    expect(store.busy()).toBe(false);
  });

  it('sends the same place afresh once a lost response is known to have landed', () => {
    store.load('born-and-raised');
    http.expectOne('/api/born-and-raised/daily').flush(gameState({ game: 'born-and-raised' }));
    store.guessPlace('TX');
    const first = http.expectOne('/api/born-and-raised/7/guess');
    const id = first.request.body.requestId;
    first.error(new ProgressEvent('error'));
    http.expectOne('/api/born-and-raised/puzzles/7').flush(gameState({ game: 'born-and-raised', guesses: [{ ...guess('Someone'), requestId: id }] }));

    // The next player was born in Texas too: a new guess, not a retry of the saved one.
    store.guessPlace('TX');
    const second = http.expectOne('/api/born-and-raised/7/guess');
    expect(second.request.body.requestId).not.toBe(id);
    second.flush(gameState({ game: 'born-and-raised' }));
  });

  it('reuses a receipt when both submission and recovery fail', () => {
    store.load('scouting-report');
    http.expectOne('/api/scouting-report/daily').flush(gameState());
    store.guess(30);
    const first = http.expectOne('/api/scouting-report/7/guess');
    const receipt = first.request.body.requestId;
    first.error(new ProgressEvent('error'));
    http.expectOne('/api/scouting-report/puzzles/7').error(new ProgressEvent('error'));
    store.guess(30);
    const retry = http.expectOne('/api/scouting-report/7/guess');
    expect(retry.request.body.requestId).toBe(receipt);
    retry.flush(gameState());
  });

});
