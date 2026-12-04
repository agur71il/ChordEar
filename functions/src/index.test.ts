import { describe, expect, it } from 'vitest';
import { parseChord } from '@chordear/core';

describe('functions', () => {
  it('can import core', () => {
    expect(parseChord('Am')?.root).toBe('A');
  });
});
