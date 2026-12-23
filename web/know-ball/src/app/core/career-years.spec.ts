import { careerYears } from './career-years';

describe('careerYears', () => {
  it('ends an NBA or NHL career in the year its last season ended', () => {
    expect(careerYears(1997, 2015, 'nba', '2026-12-22')).toBe('1997–2016');
    expect(careerYears(2003, 2003, 'nhl', '2026-12-22')).toBe('2003–2004');
  });

  it('says since when for a player in the season under way on the puzzle\'s day', () => {
    expect(careerYears(2015, 2026, 'nba', '2026-12-22')).toBe('since 2015');
    expect(careerYears(2015, 2026, 'nba', '2027-05-01')).toBe('2015–2027');
  });

  it('leaves the NFL\'s and MLB\'s years alone, and a player with no years blank', () => {
    expect(careerYears(2000, 2022, 'nfl', '2026-12-22')).toBe('2000–2022');
    expect(careerYears(2025, 2025, 'mlb', null)).toBe('2025');
    expect(careerYears(null, 2015, 'nba', null)).toBe('');
  });
});
