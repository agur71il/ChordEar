import { describe, expect, it, vi } from 'vitest';
import { SourceError } from '@chordear/core';
import { BlockList, PROBE_DELAYS_MS, probeDueSites, type BlockedSite, type ProbeSource } from './blockedSites';
import { NotSentError } from './hostLimiter';

const HOUR = 3600_000;

function setup(initial: Record<string, BlockedSite> = {}) {
  let now = 1_000;
  const marks: Record<string, BlockedSite> = { ...initial };
  const store = {
    list: vi.fn(async () => ({ ...marks })),
    mark: vi.fn(async (id: string, site: BlockedSite) => void (marks[id] = site)),
    remove: vi.fn(async (id: string) => void delete marks[id]),
  };
  const events: unknown[] = [];
  const blockList = new BlockList(store, { now: () => now, onChange: (e) => events.push(e) });
  return { blockList, marks, store, events, at: (t: number) => (now = t) };
}

const site = (id: string, fetch: ProbeSource['fetch'], langs = ['he']): ProbeSource => ({ id, langs, fetch: vi.fn(fetch) });
const timeout = async () => Promise.reject(new SourceError('transient', 'tab4u: timed out after 8000 ms'));

describe('temporary block marks', () => {
  it('re-checks after 10 minutes, 12, 24 and 48 hours, and makes the mark permanent only when all four fail', async () => {
    const { blockList, marks, events, at } = setup();
    await blockList.ready();
    await blockList.mark('tab4u', 'tab4u: HTTP 403');
    const tab4u = site('tab4u', timeout);
    expect(blockList.isBlocked('tab4u')).toBe(true);

    // Not due yet: no request.
    expect(await probeDueSites(blockList, [tab4u])).toEqual([]);
    expect(tab4u.fetch).not.toHaveBeenCalled();

    for (const [i, delay] of PROBE_DELAYS_MS.entries()) {
      at(1_000 + delay);
      expect(await probeDueSites(blockList, [tab4u])).toEqual([{ site: 'tab4u', answered: false }]);
      expect(tab4u.fetch).toHaveBeenCalledTimes(i + 1);
      if (i < PROBE_DELAYS_MS.length - 1) expect(marks.tab4u).toMatchObject({ probes: i + 1, probeAt: 1_000 + PROBE_DELAYS_MS[i + 1]! });
    }
    expect(marks.tab4u).toEqual({ at: 1_000, reason: 'tab4u: timed out after 8000 ms', probes: 4, confirmedAt: 1_000 + 48 * HOUR });
    expect(events.map((e) => (e as { event: string }).event)).toEqual(['temporary', 'probe-failed', 'probe-failed', 'probe-failed', 'permanent']);

    // Permanent: never re-checked again (removed by hand only).
    at(1_000 + 1000 * HOUR);
    expect(await probeDueSites(blockList, [tab4u])).toEqual([]);
    expect(blockList.isBlocked('tab4u')).toBe(true);
  });

  it('removes the mark as soon as a re-check gets any answer (even "not found")', async () => {
    const { blockList, marks, store, at } = setup();
    await blockList.ready();
    await blockList.mark('unichord', 'unichord: HTTP 429');
    at(1_000 + 12 * HOUR);
    // The 10-minute check was missed (the job runs every 30 minutes): the due check runs once.
    const unichord = site('unichord', async () => null);
    expect(await probeDueSites(blockList, [unichord])).toEqual([{ site: 'unichord', answered: true }]);
    expect(unichord.fetch).toHaveBeenCalledWith({ title: 'ירושלים של זהב', artist: 'נעמי שמר', lang: 'he' });
    expect(blockList.isBlocked('unichord')).toBe(false);
    expect(store.remove).toHaveBeenCalledWith('unichord');
    expect(marks).toEqual({});
  });

  it('leaves marks set by hand alone and retries a check that could not be sent', async () => {
    const { blockList, marks, at } = setup({ nagnu: { at: 0, reason: 'nagnu: HTTP 403 (marked by hand)' } });
    await blockList.ready();
    await blockList.mark('ultimate-guitar', 'ultimate-guitar: HTTP 429');
    at(1_000 + PROBE_DELAYS_MS[0]);
    const nagnu = site('nagnu', async () => null);
    const ug = site('ultimate-guitar', async () => Promise.reject(new NotSentError('outbound limit')), ['en']);
    expect(await probeDueSites(blockList, [nagnu, ug])).toEqual([]);
    expect(nagnu.fetch).not.toHaveBeenCalled();
    expect(ug.fetch).toHaveBeenCalledWith({ title: 'Yellow', artist: 'Coldplay', lang: 'en' });
    expect(marks['ultimate-guitar']).toMatchObject({ probes: 0 });
    expect(blockList.due()).toEqual(['ultimate-guitar']);
  });
});
