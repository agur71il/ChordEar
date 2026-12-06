import { describe, expect, it, vi } from 'vitest';
import { SourceError } from '@chordear/core';
import { decodeChordsId, encodeChordsId, isAllowedChordsUrl } from './chordsId';
import { createEchordsSource } from './echords';
import { createNagnuSource } from './nagnu';
import { createTab4uSource } from './tab4u';
import { createTabs4AcousticSource } from './tabs4acoustic';
import { createTavimlekulamSource } from './tavimlekulam';
import { createUltimateGuitarSource } from './ultimateGuitar';
import { createUnichordSource } from './unichord';

const UG = 'https://tabs.ultimate-guitar.com/tab/coldplay/yellow-chords-114080';
const raw = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

describe('chords ids (SSRF protection)', () => {
  it('round-trips a sheet on its own site', () => {
    const id = encodeChordsId({ source: 'ultimate-guitar', url: UG });
    expect(id).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(decodeChordsId(id)).toEqual({ source: 'ultimate-guitar', url: UG });
  });

  it.each([
    ['a foreign host', { source: 'tab4u', url: 'https://evil.example/tabs/songs/1.html' }],
    ['another chord site', { source: 'tab4u', url: 'https://www.nagnu.co.il/x' }],
    ['a look-alike host', { source: 'tab4u', url: 'https://www.tab4u.com.evil.example/x' }],
    ['plain http', { source: 'tab4u', url: 'http://www.tab4u.com/x' }],
    ['credentials', { source: 'tab4u', url: 'https://user:pw@www.tab4u.com/x' }],
    ['a port', { source: 'tab4u', url: 'https://www.tab4u.com:8443/x' }],
    ['metadata IP', { source: 'nagnu', url: 'http://169.254.169.254/latest' }],
    ['an unknown source', { source: 'localhost', url: 'https://www.tab4u.com/x' }],
    ['a non-string url', { source: 'tab4u', url: 42 }],
  ])('rejects %s', (_, value) => {
    expect(decodeChordsId(raw(value))).toBeNull();
  });

  it('rejects malformed ids', () => {
    for (const id of ['', 'not base64!', raw('just a string'), raw(null), 'e30', 'x'.repeat(3000), 42]) {
      expect(decodeChordsId(id)).toBeNull();
    }
  });

  it('accepts every site host', () => {
    expect(isAllowedChordsUrl('tab4u', 'https://www.tab4u.com/tabs/songs/1.html')).toBe(true);
    expect(isAllowedChordsUrl('nagnu', 'https://www.nagnu.co.il/%D7%90')).toBe(true);
    expect(isAllowedChordsUrl('e-chords', 'https://www.e-chords.com/chords/coldplay/yellow')).toBe(true);
    expect(isAllowedChordsUrl('ultimate-guitar', UG)).toBe(true);
    expect(isAllowedChordsUrl('tavimlekulam', 'https://tavimlekulam.co.il/%D7%90/x/y/')).toBe(true);
    expect(isAllowedChordsUrl('unichord', 'https://unichord.co.il/shirim/x/')).toBe(true);
  });

  it.each([
    ['tab4u', createTab4uSource],
    ['nagnu', createNagnuSource],
    ['ultimate-guitar', createUltimateGuitarSource],
    ['e-chords', createEchordsSource],
    ['tavimlekulam', createTavimlekulamSource],
    ['unichord', createUnichordSource],
    ['tabs4acoustic', createTabs4AcousticSource],
  ] as const)('%s fetchByUrl never requests a foreign URL', async (_, create) => {
    const fetchFn = vi.fn(async () => new Response('x'));
    const source = create({ fetchFn });
    await expect(source.fetchByUrl('https://evil.example/x')).rejects.toBeInstanceOf(SourceError);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
