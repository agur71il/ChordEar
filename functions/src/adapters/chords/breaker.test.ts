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

  it('does not count our own outbound limit against the site', async () => {
    const { OutboundLimitError } = await import('../../hostLimiter');
    const source: ChordsSource = {
      id: 'tab4u',
      langs: ['he'],
      fetch: vi.fn(async () => Promise.reject(new OutboundLimitError('www.tab4u.com'))),
      fetchByUrl: vi.fn(async () => null),
      searchCandidates: vi.fn(async () => []),
    };
    const guarded = withCircuitBreaker(source, { failures: 1 });
    await expect(guarded.fetch({ title: 'x', artist: 'y', lang: 'he' })).rejects.toBeInstanceOf(OutboundLimitError);
    expect(guarded.isOpen()).toBe(false);
  });

  it('marks a site that keeps refusing us as blocked and stops requesting it, on every server instance', async () => {
    const { BlockList } = await import('../../blockedSites');
    let now = 0;
    const marks: Record<string, { at: number; reason: string }> = {};
    const store = { list: vi.fn(async () => ({ ...marks })), mark: vi.fn(async (id: string, site: { at: number; reason: string }) => void (marks[id] = site)) };
    const forbidden = () => Promise.reject(new SourceError('rate-limited', 'nagnu: HTTP 403'));
    const source: ChordsSource = { id: 'nagnu', langs: ['he'], fetch: vi.fn(forbidden), fetchByUrl: vi.fn(forbidden), searchCandidates: vi.fn(forbidden) };
    const blockList = new BlockList(store, { now: () => now, refreshMs: 60_000 });
    const guarded = withCircuitBreaker(source, { failures: 2, cooldownMs: 1000, now: () => now, blockList, blockAfter: 6 });
    const query = { title: 'x', artist: 'y', lang: 'he' as const };

    // A refusal counts 2 points: 403, 403 (breaker pauses), then after the pause a third 403 marks the site.
    await expect(guarded.fetch(query)).rejects.toMatchObject({ kind: 'rate-limited' });
    await expect(guarded.fetch(query)).rejects.toMatchObject({ kind: 'rate-limited' });
    expect(store.mark).not.toHaveBeenCalled();
    now = 1001;
    await expect(guarded.fetch(query)).rejects.toMatchObject({ kind: 'rate-limited' });
    expect(marks.nagnu).toEqual({ at: 1001, reason: 'nagnu: HTTP 403' });

    now = 1_000_000;
    await expect(guarded.searchCandidates('x')).rejects.toThrow('nagnu: marked as blocking our server');
    expect(source.searchCandidates).not.toHaveBeenCalled();

    // Another server instance picks the mark up from the store without ever calling the site.
    const other: ChordsSource = { ...source, fetch: vi.fn(forbidden) };
    const elsewhere = withCircuitBreaker(other, { blockList: new BlockList(store) });
    await expect(elsewhere.fetch(query)).rejects.toThrow('marked as blocking our server');
    expect(other.fetch).not.toHaveBeenCalled();

    // The mark is removed by hand: once this instance re-reads the marks (in the background), the site is tried again.
    delete marks.nagnu;
    now += 60_000;
    await blockList.ready();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(blockList.isBlocked('nagnu')).toBe(false);
  });
});
