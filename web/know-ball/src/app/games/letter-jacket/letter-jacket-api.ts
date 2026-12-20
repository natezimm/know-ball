import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { LetterStatus } from './scoring';

export interface StartedGame {
  gameId: string;
  wordLength: number;
  maxAttempts: number;
}

export interface SavedGame extends StartedGame {
  guesses: { requestId: string; word: string; score: LetterStatus[] }[];
  complete: boolean;
  won: boolean;
  answer: string | null;
  letterHint: { position: number; letter: string } | null;
  /** The daily keeps its category hint on the server; a practice round keeps it in the browser. */
  categoryHint?: string | null;
}

/** A word outside the dictionary comes back as just `{ valid: false }`. `answer` is only sent once the game is over. */
export interface GuessResult {
  valid: boolean;
  score?: LetterStatus[];
  won?: boolean;
  complete?: boolean;
  attemptsRemaining?: number;
  answer?: string;
  /** The daily sends the word's category with the word once the round is over. */
  category?: string;
}

export type HintType = 'category' | 'letter';

/** A category hint fills `category`; a letter hint fills `position` (1-based) and `letter`. */
export interface HintResult {
  category?: string;
  position?: number;
  letter?: string;
}

/** What a board needs from a round, practice or daily: resume it, guess, give up and open hints. */
export interface LetterJacketRounds {
  getGame(gameId: string): Observable<SavedGame>;
  submitGuess(gameId: string, word: string, requestId: string): Observable<GuessResult>;
  giveUp(gameId: string): Observable<SavedGame>;
  requestHint(gameId: string, type: HintType): Observable<HintResult>;
}

/** The practice rounds: a random word of the length asked for, kept on the server for a few idle hours. */
@Injectable({ providedIn: 'root' })
export class LetterJacketApi implements LetterJacketRounds {
  private readonly http = inject(HttpClient);

  startGame(wordLength: number): Observable<StartedGame> {
    return this.http.post<StartedGame>('/api/letter-jacket/games', { wordLength });
  }

  getGame(gameId: string): Observable<SavedGame> {
    return this.http.get<SavedGame>(`/api/letter-jacket/games/${encodeURIComponent(gameId)}`);
  }

  submitGuess(gameId: string, word: string, requestId: string): Observable<GuessResult> {
    return this.http.post<GuessResult>(`/api/letter-jacket/games/${encodeURIComponent(gameId)}/guesses`, { word, requestId });
  }

  /** Ends the round as a loss; the saved round comes back with its word. */
  giveUp(gameId: string): Observable<SavedGame> {
    return this.http.post<SavedGame>(`/api/letter-jacket/games/${encodeURIComponent(gameId)}/give-up`, null);
  }

  requestHint(gameId: string, type: HintType): Observable<HintResult> {
    return this.http.post<HintResult>(`/api/letter-jacket/games/${encodeURIComponent(gameId)}/hint`, { type });
  }
}
