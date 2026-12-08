import { describe, expect, it } from 'vitest';
import { autoReport } from './feedback';
import type { SongData } from './songService';

describe('autoReport (songs found but not shown in full)', () => {
  const lyricsOnly: SongData = {
    title: 'ירח',
    artist: 'שלמה ארצי',
    lang: 'he',
    synced: true,
    lines: [{ timeMs: 0, text: 'ירח', segments: [{ text: 'ירח' }], matched: false }],
    sources: { lyrics: 'lrclib', unavailable: ['tab4u'] },
  };

  it('keeps one document per song per day, with what each source answered', () => {
    const day = new Date('2026-12-08T10:00:00Z');
    const { id, report } = autoReport(
      {
        title: 'ירח',
        artist: 'שלמה ארצי',
        missing: 'chords',
        song: lyricsOnly,
        attempts: { lyrics: [{ sourceId: 'lrclib', outcome: 'found' }], chords: [{ sourceId: 'tab4u', outcome: 'transient', detail: 'tab4u: timed out after 8000 ms' }] },
      },
      day,
    );
    expect(id).toMatch(/^auto-2026-12-08-[0-9a-f]{16}$/);
    expect(autoReport({ title: ' ירח ', artist: 'שלמה ארצי', missing: 'chords' }, new Date('2026-12-08T22:00:00Z')).id).toBe(id);
    expect(autoReport({ title: 'ירח', artist: 'שלמה ארצי', missing: 'chords' }, new Date('2026-12-09T01:00:00Z')).id).not.toBe(id);
    expect(report).toEqual({
      kind: 'auto',
      category: 'missing-chords',
      song: { title: 'ירח', artist: 'שלמה ארצי', lang: 'he', synced: true, sources: { lyrics: 'lrclib' }, lineCount: 1, chordLineCount: 0 },
      context: {
        attempts: { lyrics: ['lrclib: found'], chords: ['tab4u: transient (tab4u: timed out after 8000 ms)'] },
        unavailable: ['tab4u'],
      },
    });
  });

  it('marks a song that could not be shown at all', () => {
    const { report } = autoReport({ title: 'x', artist: 'y', missing: 'both' });
    expect(report).toMatchObject({ category: 'not-shown', song: { title: 'x', artist: 'y', sources: {} }, context: { attempts: { lyrics: [], chords: [] } } });
  });
});
