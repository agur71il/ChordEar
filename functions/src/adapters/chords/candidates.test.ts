import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createEchordsSource } from './echords';
import { createNagnuSource } from './nagnu';
import { createTab4uSource } from './tab4u';
import { createUltimateGuitarSource } from './ultimateGuitar';

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), 'utf8');

/** Answers the first request (search) with `search` and every later one (song page) with `page`. */
function fetchSequence(search: string, page = '') {
  let calls = 0;
  return vi.fn(async (_input: string | URL | Request) => new Response(calls++ === 0 ? search : page));
}

describe('chord sources: searchCandidates / fetchByUrl (contract)', () => {
  it('tab4u lists its search rows and loads a picked sheet by URL', async () => {
    const fetchFn = fetchSequence(fixture('tab4u-search.html'), fixture('tab4u-song.html'));
    const source = createTab4uSource({ fetchFn });
    const hits = await source.searchCandidates('ירושלים של זהב');
    expect(hits.length).toBeGreaterThan(1);
    expect(hits[0]).toMatchObject({ title: 'ירושלים של זהב', artist: 'נעמי שמר' });
    const sheet = await source.fetchByUrl(hits[0]!.url);
    expect(fetchFn).toHaveBeenLastCalledWith(hits[0]!.url, expect.anything());
    expect(sheet).toMatchObject({ url: hits[0]!.url });
    expect(sheet!.chordPro).toContain('[');
  });

  it('nagnu lists song links', async () => {
    const hits = await createNagnuSource({ fetchFn: fetchSequence(fixture('nagnu-search.html')) }).searchCandidates('x');
    expect(hits.length).toBeGreaterThan(0);
    for (const h of hits) expect(h.url).toMatch(/^https:\/\/www\.nagnu\.co\.il\//);
  });

  it('ultimate-guitar lists only "Chords" versions with rating and votes', async () => {
    const fetchFn = fetchSequence(fixture('ug-search-yellow.html'), fixture('ug-tab-yellow.html'));
    const source = createUltimateGuitarSource({ fetchFn });
    const hits = await source.searchCandidates('coldplay yellow');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]).toMatchObject({ title: expect.stringMatching(/yellow/i), artist: 'Coldplay', rating: expect.any(Number), votes: expect.any(Number) });
    for (const h of hits) expect(h.url).toMatch(/^https:\/\/tabs\.ultimate-guitar\.com\//);
    const sheet = await source.fetchByUrl(hits[0]!.url);
    expect(sheet).toMatchObject({ url: hits[0]!.url, title: expect.any(String), artist: 'Coldplay' });
  });

  it('e-chords lists guitar-chord songs', async () => {
    const hits = await createEchordsSource({ fetchFn: fetchSequence(fixture('echords-search-yellow.json')) }).searchCandidates('coldplay yellow');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.url).toMatch(/^https:\/\/www\.e-chords\.com\/chords\//);
  });
});
