import { describe, expect, it, vi } from 'vitest';
import { errorForStatus, orderSources, SourceError, SourceRouter, type SongQuery, type Source } from './sources';

const he: SongQuery = { title: 'שיר', artist: 'אמן', lang: 'he' };
const en: SongQuery = { title: 'Song', artist: 'Artist', lang: 'en' };

function source(id: string, langs: ('he' | 'en')[], impl: Source<string>['fetch']): Source<string> {
  return { id, langs, fetch: vi.fn(impl) };
}

const found = (v: string) => async () => v;
const notFound = async () => null;

describe('orderSources', () => {
  it('puts sources for the language first, keeping priority', () => {
    const list = [
      source('ug', ['en'], notFound),
      source('tab4u', ['he', 'en'], notFound),
      source('nagnu', ['he'], notFound),
    ];
    expect(orderSources(list, 'he').map((s) => s.id)).toEqual(['tab4u', 'nagnu', 'ug']);
    expect(orderSources(list, 'en').map((s) => s.id)).toEqual(['ug', 'tab4u', 'nagnu']);
  });
});

describe('SourceRouter', () => {
  it('Hebrew query hits Tab4U before UG', async () => {
    const tab4u = source('tab4u', ['he'], found('tab4u-chords'));
    const ug = source('ug', ['en'], found('ug-chords'));
    const { result } = await new SourceRouter([ug, tab4u]).first(he);
    expect(result).toEqual({ sourceId: 'tab4u', value: 'tab4u-chords' });
    expect(ug.fetch).not.toHaveBeenCalled();
  });

  it('falls back when a source returns nothing or fails', async () => {
    const router = new SourceRouter([
      source('a', ['en'], notFound),
      source('b', ['en'], async () => {
        throw new SourceError('format-changed', 'html changed');
      }),
      source('c', ['en'], async () => {
        throw new Error('boom');
      }),
      source('d', ['en'], found('d')),
    ]);
    const { result, attempts } = await router.first(en);
    expect(result?.sourceId).toBe('d');
    expect(attempts.map((a) => a.outcome)).toEqual(['not-found', 'format-changed', 'error', 'found']);
  });

  it('retries a transient error once', async () => {
    let calls = 0;
    const flaky = source('flaky', ['en'], async () => {
      if (calls++ === 0) throw new SourceError('transient', 'timeout');
      return 'ok';
    });
    const { result } = await new SourceRouter([flaky]).first(en);
    expect(result?.value).toBe('ok');
    expect(flaky.fetch).toHaveBeenCalledTimes(2);
  });

  it('gives up after two transient errors', async () => {
    const down = source('down', ['en'], async () => {
      throw new SourceError('transient', '503');
    });
    const { result, attempts } = await new SourceRouter([down]).first(en);
    expect(result).toBeNull();
    expect(attempts).toEqual([{ sourceId: 'down', outcome: 'transient', detail: '503' }]);
    expect(down.fetch).toHaveBeenCalledTimes(2);
  });

  it('disables a rate-limited source for the cooldown period', async () => {
    let t = 0;
    const limited = source('limited', ['en'], async () => {
      throw new SourceError('rate-limited', '429');
    });
    const router = new SourceRouter([limited], { now: () => t, cooldownMs: 1000 });

    await router.first(en);
    expect(router.isDisabled('limited')).toBe(true);
    expect((await router.first(en)).attempts[0]!.outcome).toBe('skipped');
    expect(limited.fetch).toHaveBeenCalledTimes(1);

    t = 1001;
    expect(router.isDisabled('limited')).toBe(false);
  });

  it('can be restricted to a single source', async () => {
    const a = source('a', ['en'], found('a'));
    const b = source('b', ['en'], found('b'));
    const { result } = await new SourceRouter([a, b]).first(en, 'b');
    expect(result?.sourceId).toBe('b');
    expect(a.fetch).not.toHaveBeenCalled();
  });
});

describe('errorForStatus', () => {
  it.each([
    [200, null],
    [404, null],
    [429, 'rate-limited'],
    [403, 'rate-limited'],
    [500, 'transient'],
    [503, 'transient'],
  ] as const)('%d -> %s', (status, kind) => {
    expect(errorForStatus(status, 'x')?.kind ?? null).toBe(kind);
  });
});
