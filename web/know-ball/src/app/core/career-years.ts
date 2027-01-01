import { League } from './game-api';

/** A spell that has not ended, written one way on every page: "2022–now". The player search on the server writes it too. */
export const untilNow = (from: number): string => `${from}–now`;

/**
 * A career's years as fans say them. The API's years are each season's first, so an NBA or NHL career ends a year after
 * its last one: Tim Duncan's 1997 to 2015 seasons are "1997–2016". One whose last season is not over yet on the puzzle's
 * day reads "2015–now".
 */
export function careerYears(from: number | null, to: number | null, league: League, day: string | null): string {
  if (from == null) return '';
  const spansNewYear = league === 'nba' || league === 'nhl';
  const last = (to ?? from) + (spansNewYear ? 1 : 0);
  const played = day ? Number(day.slice(0, 4)) : new Date().getFullYear();
  if (spansNewYear && last > played) return untilNow(from);
  return last === from ? `${from}` : `${from}–${last}`;
}
