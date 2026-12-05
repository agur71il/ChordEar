import { describe, expect, it, vi } from 'vitest';
import { SourceError } from '@chordear/core';
import { withCircuitBreaker } from './breaker';
import type { ChordsSource } from './types';

describe('withCircuitBreaker', () => {
  it('fails fast for the cooldown after repeated timeouts, then tries again; a success resets the count', async () => {
    let now = 0;
    const timeout = () => Promise.reject(new SourceError('transient', 'tab4u: timed out after 8000 ms'));
    const source: ChordsSource = {
      id: 'tab4u',
      langs: ['he'],
      fetch: vi.fn(timeout),
      fetchByUrl: vi.fn(timeout),
      searchCandidates: vi.fn(async () => []),
    };
    const guarded = withCircuitBreaker(source, { failures: 2, cooldownMs: 1000, now: () => now });
    const query = { title: 'x', artist: 'y', lang: 'he' as const };

    await expect(guarded.fetch(query)).rejects.toMatchObject({ kind: 'transient' });
    await guarded.searchCandidates('ok');
    await expect(guarded.fetch(query)).rejects.toMatchObject({ kind: 'transient' });
    expect(guarded.isOpen()).toBe(false);
    await expect(guarded.fetchByUrl('u')).rejects.toMatchObject({ kind: 'transient' });
    expect(guarded.isOpen()).toBe(true);

    await expect(guarded.searchCandidates('x')).rejects.toMatchObject({ kind: 'rate-limited' });
    expect(source.searchCandidates).toHaveBeenCalledTimes(1);
    now = 1001;
    await expect(guarded.searchCandidates('x')).resolves.toEqual([]);
  });
});
