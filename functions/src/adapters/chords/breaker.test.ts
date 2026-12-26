import { describe, expect, it, vi } from 'vitest';
import { SourceError } from '@chordear/core';
import { withCircuitBreaker } from './breaker';
import type { ChordsSource } from './types';
import type { BlockedSite } from '../../blockedSites';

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
    const marks: Record<string, BlockedSite> = {};
    const store = { list: vi.fn(async () => ({ ...marks })), mark: vi.fn(async (id: string, site: BlockedSite) => void (marks[id] = site)), remove: vi.fn(async (id: string) => void delete marks[id]) };
    const forbidden = () => Promise.reject(new SourceError('rate-limited', 'nagnu: HTTP 403'));
    const source: ChordsSource = { id: 'nagnu', langs: ['he'], fetch: vi.fn(forbidden), fetchByUrl: vi.fn(forbidden), searchCandidates: vi.fn(forbidden) };
    const blockList = new BlockList(store, { now: () => now, refreshMs: 60_000 });
    const guarded = withCircuitBreaker(source, { failures: 2, cooldownMs: 1000, now: () => now, blockList, blockAfter: 3 });
    const query = { title: 'x', artist: 'y', lang: 'he' as const };

    // 403, 403 (breaker pauses), then after the pause a third 403 marks the site – temporarily, re-checked in 10 minutes.
    await expect(guarded.fetch(query)).rejects.toMatchObject({ kind: 'rate-limited' });
    await expect(guarded.fetch(query)).rejects.toMatchObject({ kind: 'rate-limited' });
    expect(store.mark).not.toHaveBeenCalled();
    now = 1001;
    await expect(guarded.fetch(query)).rejects.toMatchObject({ kind: 'rate-limited' });
    expect(marks.nagnu).toEqual({ at: 1001, reason: 'nagnu: HTTP 403', probeAt: 1001 + 10 * 60_000, probes: 0 });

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

  it('pauses a site that keeps timing out for longer each time (5, 15, 60 minutes) and never marks it', async () => {
    const { BlockList } = await import('../../blockedSites');
    let now = 0;
    const store = { list: vi.fn(async () => ({})), mark: vi.fn(async () => {}), remove: vi.fn(async () => {}) };
    const timeout = () => Promise.reject(new SourceError('transient', 'tab4u: timed out after 8000 ms'));
    const source: ChordsSource = { id: 'tab4u', langs: ['he'], fetch: vi.fn(timeout), fetchByUrl: vi.fn(timeout), searchCandidates: vi.fn(timeout) };
    const onPause = vi.fn();
    const guarded = withCircuitBreaker(source, { failures: 1, now: () => now, blockList: new BlockList(store, { now: () => now }), onPause });
    const query = { title: 'x', artist: 'y', lang: 'he' as const };
    for (const minutes of [5, 15, 60, 60, 60, 60]) {
      await expect(guarded.fetch(query)).rejects.toMatchObject({ kind: 'transient' });
      expect(onPause).toHaveBeenLastCalledWith('tab4u', minutes * 60_000, 'tab4u: timed out after 8000 ms');
      now += minutes * 60_000 - 1;
      await expect(guarded.fetch(query)).rejects.toThrow('paused');
      now += 1;
    }
    expect(store.mark).not.toHaveBeenCalled();
  });

  it('does not count failures that never reached the site, nor refusals while other sites fail too', async () => {
    const { BlockList } = await import('../../blockedSites');
    const { NotSentError } = await import('../../hostLimiter');
    const { OutageWatch } = await import('./breaker');
    const store = { list: vi.fn(async () => ({})), mark: vi.fn(async () => {}), remove: vi.fn(async () => {}) };
    const query = { title: 'x', artist: 'y', lang: 'he' as const };

    // Unichord's remembered catalog failure: no request was sent.
    const notSent = () => Promise.reject(new NotSentError('unichord: catalog recently unavailable'));
    const unichord: ChordsSource = { id: 'unichord', langs: ['he'], fetch: vi.fn(notSent), fetchByUrl: vi.fn(notSent), searchCandidates: vi.fn(notSent) };
    const cached = withCircuitBreaker(unichord, { failures: 1, blockAfter: 1, blockList: new BlockList(store) });
    for (let i = 0; i < 10; i++) await expect(cached.fetch(query)).rejects.toBeInstanceOf(NotSentError);
    expect(cached.isOpen()).toBe(false);

    // Two sites failing within minutes: the server's own network, so no site is marked.
    const outage = new OutageWatch();
    const refuse = (id: string) => () => Promise.reject(new SourceError('rate-limited', `${id}: HTTP 403`));
    const site = (id: 'tab4u' | 'nagnu'): ChordsSource => ({ id, langs: ['he'], fetch: vi.fn(refuse(id)), fetchByUrl: vi.fn(refuse(id)), searchCandidates: vi.fn(refuse(id)) });
    const blockList = new BlockList(store);
    const a = withCircuitBreaker(site('tab4u'), { failures: 99, blockAfter: 2, blockList, outage });
    const b = withCircuitBreaker(site('nagnu'), { failures: 99, blockAfter: 2, blockList, outage });
    for (let i = 0; i < 3; i++) {
      await expect(a.fetch(query)).rejects.toMatchObject({ kind: 'rate-limited' });
      await expect(b.fetch(query)).rejects.toMatchObject({ kind: 'rate-limited' });
    }
    expect(store.mark).not.toHaveBeenCalled();
  });
});
