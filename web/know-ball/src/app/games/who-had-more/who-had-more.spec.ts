import { provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { GuessRecord } from '../../core/game-api';
import { gameState } from '../../core/testing';
import { REVEAL_MS, MatchupAnswer, MatchupFeedback, MatchupPayload, WhoHadMore, facts, matchupRounds, shareMarks, shown } from './who-had-more';

const player = (playerId: number, name: string) => ({ playerId, name, headshotUrl: null, position: 'F', fromYear: 2003, toYear: 2025 });
const payload: MatchupPayload = {
  rounds: Array.from({ length: 10 }, (_, i) => ({ stat: i % 2 ? 'Games played' : 'Career points', players: [player(i * 2 + 1, `Left ${i + 1}`), player(i * 2 + 2, `Right ${i + 1}`)] })),
};
const pick = (round: number, side: number, winner: number, approximate = false): GuessRecord<MatchupFeedback> => ({
  playerId: round * 2 + 1 + side, name: `${side ? 'Right' : 'Left'} ${round + 1}`, headshotUrl: null, correct: side === winner,
  feedback: { round, pick: side, winner, values: ['38,400', '28,900'], approximate }, place: side ? 'B' : 'A',
});
const answer: MatchupAnswer = { rounds: payload.rounds.map((_, i) => ({ winner: i % 2, values: ['1,200', '1,100'], approximate: false })) };

describe('Who Had More', () => {
  describe('rounds', () => {
    it('knows the numbers of the matchups picked, and of every matchup once the day is over', () => {
      const guesses = [pick(0, 0, 0, true), pick(1, 1, 0)];
      const playing = matchupRounds(payload, guesses, null);
      expect(playing.map((r) => r.correct)).toEqual([true, false, null, null, null, null, null, null, null, null]);
      expect(playing[2].values).toBeNull();
      expect(shown(playing[0], 0)).toBe('about 38,400');
      expect(shown(playing[1], 1)).toBe('28,900');

      const over = matchupRounds(payload, guesses, answer);
      expect(over[2].values).toEqual(['1,200', '1,100']);
      expect(over[2].pick).toBeNull();
      expect(over[3].winner).toBe(1);
    });

    it('shares a dot for each matchup played and none for those never reached', () => {
      const rounds = matchupRounds(payload, [pick(0, 0, 0), pick(1, 1, 1), pick(2, 0, 1)], answer);
      expect(shareMarks(rounds)).toBe('●●○');
    });

    it('says a player\'s years and position', () => {
      expect(facts(player(1, 'LeBron James'), 'nba', '2026-12-22')).toBe('2003–2026 · F');
      expect(facts({ ...player(2, 'One Year'), toYear: 2003, position: null }, 'nfl')).toBe('2003');
    });
  });

  describe('page', () => {
    let fixture: ComponentFixture<WhoHadMore>;
    let http: HttpTestingController;
    let el: HTMLElement;

    async function open(overrides = {}) {
      TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([])] });
      fixture = TestBed.createComponent(WhoHadMore);
      http = TestBed.inject(HttpTestingController);
      el = fixture.nativeElement;
      await fixture.whenStable();
      http.expectOne('/api/who-had-more/daily').flush(gameState({ game: 'who-had-more', maxGuesses: 10, payload, ...overrides }));
      await fixture.whenStable();
    }

    const dots = () => [...el.querySelectorAll('.dots i')].map((i) => i.className);
    const sides = () => [...el.querySelectorAll<HTMLButtonElement>('.side')];

    afterEach(() => http.verify());

    it('shows the first matchup as two buttons and no player search', async () => {
      await open();

      expect(el.querySelector('.stat')?.textContent).toBe('Career points');
      expect(el.querySelector('.sign .kb-label')?.textContent).toContain('Matchup 1 of 10');
      expect(sides().map((b) => b.querySelector('b')?.textContent)).toEqual(['Left 1', 'Right 1']);
      expect(el.querySelector('app-player-search')).toBeNull();
      expect(dots()).toEqual(Array(10).fill(''));
    });

    it('sends a tap as a side and shows both numbers when it comes back', async () => {
      await open();

      sides()[1].click();
      const request = http.expectOne('/api/who-had-more/7/guess');
      expect(request.request.body).toEqual(expect.objectContaining({ pick: 'B' }));
      request.flush(gameState({ game: 'who-had-more', maxGuesses: 10, payload, guesses: [pick(0, 1, 1)] }));
      await fixture.whenStable();

      expect(el.querySelector('.note')?.textContent).toContain('Right · Left 1 38,400, Right 1 28,900');
      // The cards hold up both numbers first.
      expect(el.querySelector('.sign .kb-label')?.textContent).toContain('Matchup 1 of 10');
      expect(sides().map((b) => b.querySelector('.figure')?.textContent)).toEqual(['38,400', '28,900']);
      expect(sides().map((b) => b.classList.contains('more'))).toEqual([false, true]);

      // A tap moves on without picking; left alone, the next matchup comes up by itself.
      sides()[0].click();
      await fixture.whenStable();
      expect(el.querySelector('.figure')).toBeNull();
      expect(el.querySelector('.sign .kb-label')?.textContent).toContain('Matchup 2 of 10');
      expect(el.querySelector('.run')?.textContent).toContain('1 right');
      expect(el.querySelector('.lives')?.textContent).toContain('2 misses left');
      expect(dots().slice(0, 2)).toEqual(['hit', '']);
    });

    it('forgives the first miss, and brings up the next matchup after a moment', async () => {
      await open({ guesses: [pick(0, 0, 0)] });
      // A pick saved before the page opened is not held up.
      expect(el.querySelector('.sign .kb-label')?.textContent).toContain('Matchup 2 of 10');

      vi.useFakeTimers();
      try {
        sides()[0].click();
        http.expectOne('/api/who-had-more/7/guess').flush(gameState({ game: 'who-had-more', maxGuesses: 10, payload, guesses: [pick(0, 0, 0), pick(1, 0, 1)] }));
        fixture.detectChanges();
        expect(sides()[0].classList).toContain('wrong');
        expect(el.querySelector('.lives')?.textContent).toContain('1 miss left');
        vi.advanceTimersByTime(REVEAL_MS);
        fixture.detectChanges();
        expect(el.querySelector('.sign .kb-label')?.textContent).toContain('Matchup 3 of 10');
      } finally {
        vi.useRealTimers();
      }
    });

    it('ends on the second miss with every matchup on the tape and the right picks on the result', async () => {
      const guesses = [pick(0, 1, 0), ...[1, 2, 3, 4, 5].map((r) => pick(r, r % 2, r % 2)), pick(6, 1, 0)];
      await open({ guesses, status: 'won', answer });

      expect(el.querySelector('.bout')).toBeNull();
      expect(el.querySelector('.note')?.textContent).toContain('Not Right 7');
      expect(el.querySelectorAll('.tape li').length).toBe(10);
      expect(el.querySelectorAll('.tape li.miss').length).toBe(2);
      expect(el.querySelectorAll('.tape li.unplayed').length).toBe(3);
      expect(el.querySelector('.result')?.textContent).toContain('5 right');
      expect(dots()).toEqual(['miss', 'hit', 'hit', 'hit', 'hit', 'hit', 'miss', '', '', '']);
    });
  });
});
