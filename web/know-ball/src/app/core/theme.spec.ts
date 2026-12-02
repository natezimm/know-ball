import { useMemoryStorage } from '../games/letter-jacket/memory-storage';
import { applyTheme, nextTheme, savedTheme } from './theme';

describe('theme', () => {
  beforeEach(() => useMemoryStorage());
  afterEach(() => delete document.documentElement.dataset['theme']);

  it('cycles auto, day, night', () => {
    expect([nextTheme('auto'), nextTheme('light'), nextTheme('dark')]).toEqual(['light', 'dark', 'auto']);
  });

  it('marks the page and remembers a picked theme, and forgets it on auto', () => {
    applyTheme('dark', true);
    expect(document.documentElement.dataset['theme']).toBe('dark');
    expect(savedTheme()).toBe('dark');
    applyTheme('auto', true);
    expect(document.documentElement.dataset['theme']).toBeUndefined();
    expect(savedTheme()).toBe('auto');
  });
});
