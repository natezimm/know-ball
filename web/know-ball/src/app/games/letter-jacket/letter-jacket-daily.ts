import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { GameApi, GameState, isHint } from '../../core/game-api';
import { GuessResult, HintResult, HintType, LetterJacketRounds, SavedGame } from './letter-jacket-api';
import { LetterStatus } from './scoring';

export const DAILY_SLUG = 'letter-jacket';

interface WordFeedback { word: string; score: LetterStatus[] }
interface HintFeedback { hint: { type: HintType; category?: string; position?: number; letter?: string } }
interface DailyAnswer { word: string; category: string }

/** A daily round as the board shows it, with the puzzle's place on the calendar. */
export interface DailyRound extends SavedGame {
  number: number | null;
  date: string | null;
  /** When tomorrow's word arrives; only set on today's puzzle. */
  nextPuzzleAt: string | null;
  gaveUp: boolean;
}

/** Reads the engine's copy of a daily round into the shape the practice rounds use, so one board plays both. */
export function toDailyRound(state: GameState): DailyRound {
  const words = state.guesses.filter((g) => !isHint(g));
  const hints = state.guesses.filter(isHint).map((g) => (g.feedback as HintFeedback).hint);
  const letter = hints.find((h) => h.type === 'letter');
  const category = hints.find((h) => h.type === 'category')?.category;
  const answer = state.answer as DailyAnswer | null;
  return {
    gameId: String(state.puzzleId),
    wordLength: (state.payload as { wordLength: number }).wordLength,
    maxAttempts: state.maxGuesses,
    guesses: words.map((g) => {
      const feedback = g.feedback as WordFeedback;
      return { requestId: g.requestId ?? '', word: feedback.word, score: feedback.score };
    }),
    complete: state.status !== 'playing',
    won: state.status === 'won',
    answer: answer?.word ?? null,
    letterHint: letter?.position && letter.letter ? { position: letter.position, letter: letter.letter } : null,
    // Once the round is over the category is shown with the word, opened or not.
    categoryHint: category ?? answer?.category ?? null,
    number: state.number,
    date: state.date,
    nextPuzzleAt: state.nextPuzzleAt,
    gaveUp: state.gaveUp ?? false,
  };
}

/** The daily's rounds on the engine's endpoints: the id is the puzzle's, and the player is the browser's anonymous id. */
@Injectable({ providedIn: 'root' })
export class LetterJacketDailyApi implements LetterJacketRounds {
  private readonly api = inject(GameApi);

  /** Today's round, or a past one by its puzzle id. */
  load(puzzleId?: number): Observable<DailyRound> {
    return (puzzleId === undefined ? this.api.daily(DAILY_SLUG) : this.api.puzzle(DAILY_SLUG, puzzleId)).pipe(map(toDailyRound));
  }

  getGame(gameId: string): Observable<DailyRound> {
    return this.api.puzzle(DAILY_SLUG, Number(gameId)).pipe(map(toDailyRound));
  }

  submitGuess(gameId: string, word: string, requestId: string): Observable<GuessResult> {
    return this.api.guessWord(DAILY_SLUG, Number(gameId), word, requestId).pipe(map((state) => {
      const round = toDailyRound(state);
      const last = round.guesses.at(-1);
      return {
        valid: true,
        score: last?.score,
        won: round.won,
        complete: round.complete,
        attemptsRemaining: round.maxAttempts - round.guesses.length,
        answer: round.answer ?? undefined,
        category: round.complete ? round.categoryHint ?? undefined : undefined,
      };
    }));
  }

  giveUp(gameId: string): Observable<DailyRound> {
    return this.api.giveUp(DAILY_SLUG, Number(gameId)).pipe(map(toDailyRound));
  }

  requestHint(gameId: string, type: HintType): Observable<HintResult> {
    return this.api.wordHint(DAILY_SLUG, Number(gameId), type, crypto.randomUUID()).pipe(map((state) => {
      const round = toDailyRound(state);
      return type === 'category'
        ? { category: round.categoryHint ?? undefined }
        : { position: round.letterHint?.position, letter: round.letterHint?.letter };
    }));
  }
}
