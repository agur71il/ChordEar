import { SourceError } from '@chordear/core';
import { parse } from 'node-html-parser';
import { getText, type HttpOptions } from '../../http';
import { assertChordsUrl } from './chordsId';
import { markedChordsToChordPro, pickBestCandidate } from './markedChords';
import type { ChordsResult, ChordsSearchHit, ChordsSource } from './types';

const BASE_URL = 'https://www.tabs4acoustic.com/';
const SOURCE_ID = 'tabs4acoustic' as const;

const decode = (html: string): string => parse(`<b>${html}</b>`).text.replace(/\u00a0/g, ' ');

/** "the-eagles-tabs" → "the eagles": the artist is only in the link path of a search hit. */
function artistFromUrl(url: string): string {
  const segment = /\/guitar-tabs\/([^/]+)-tabs\//.exec(url)?.[1];
  return segment ? segment.replace(/-/g, ' ').trim() : '';
}

/** Quick-search hits are the song links inside `#page_content` (the side columns list unrelated top songs). */
export function parseSearchResults(html: string): ChordsSearchHit[] {
  const start = html.indexOf('<div id="page_content">');
  if (start < 0) return [];
  const end = html.indexOf('</div>', start);
  const hits: ChordsSearchHit[] = [];
  for (const m of html.slice(start, end < 0 ? undefined : end).matchAll(/<a\b[^>]*href="([^"]*-tab-\d+\.html)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const url = new URL(decode(m[1]!), BASE_URL).toString();
    const title = decode(m[2]!.replace(/<[^>]+>/g, '')).trim();
    if (title && !hits.some((h) => h.url === url)) hits.push({ url, title, artist: artistFromUrl(url) });
  }
  return hits;
}

/** The sheet is a `<pre id="tabPre">` with chords above lyrics; every chord is a diagram link. */
export function parseSongPage(html: string, url: string): ChordsResult {
  const pre = /<pre\b[^>]*id="tabPre"[^>]*>([\s\S]*?)<\/pre>/.exec(html)?.[1];
  if (!pre) throw new SourceError('format-changed', `${SOURCE_ID}: chord sheet not found`);
  const marked = pre
    .replace(/<a\b[^>]*\bviewchord\b[^>]*>(?:<span>[\s\S]*?<\/span>)?([^<]*)<\/a>/g, (_, chord: string) => `[ch]${chord.trim()}[/ch]`)
    // "Intro: [Em][G]" writes brackets around the chord links.
    .replace(/\[(\[ch\][^[]*\[\/ch\])\]/g, '$1 ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  const chordPro = markedChordsToChordPro(decode(marked).replace(/\r\n?/g, '\n'));
  if (!/\[[^\]]+\]/.test(chordPro)) throw new SourceError('format-changed', `${SOURCE_ID}: no chords in song`);

  const opts = /\bartist:\s*"([^"]*)",\s*song:\s*"([^"]*)"/.exec(html);
  const fromTitle = /<title>([^<]*?) Guitar Tab, ([^<]*)<\/title>/.exec(html);
  const title = decode(opts?.[2] ?? fromTitle?.[1] ?? '').trim();
  const artist = decode(opts?.[1] ?? fromTitle?.[2] ?? artistFromUrl(url)).trim();
  const capo = Number(/Capo on <span[^>]*>(\d{1,2})<\/span>/.exec(html)?.[1] ?? 0);
  const header = [title && `{title: ${title}}`, artist && `{artist: ${artist}}`].filter(Boolean) as string[];
  return {
    chordPro: [...header, chordPro].join('\n'),
    url,
    ...(title ? { title } : {}),
    ...(artist ? { artist } : {}),
    ...(capo > 0 && capo < 12 ? { capo } : {}),
  };
}

const searchUrl = (term: string) => `${BASE_URL}en/search.html?FindMe=${encodeURIComponent(term.trim())}`;

export function createTabs4AcousticSource(http: HttpOptions = {}): ChordsSource {
  async function search(term: string): Promise<ChordsSearchHit[]> {
    if (!term.trim()) return [];
    const html = await getText(searchUrl(term), SOURCE_ID, http);
    return html ? parseSearchResults(html) : [];
  }

  async function fetchByUrl(url: string): Promise<ChordsResult | null> {
    assertChordsUrl(SOURCE_ID, url);
    const html = await getText(url, SOURCE_ID, http);
    return html ? parseSongPage(html, url) : null;
  }

  return {
    id: SOURCE_ID,
    langs: ['en'],
    searchCandidates: search,
    fetchByUrl,
    async fetch(query) {
      // The quick search matches song titles only.
      const hits = await search(query.title);
      const best = pickBestCandidate(
        hits.map((hit) => ({ item: hit, title: hit.title, artist: hit.artist, popularity: 0 })),
        query,
      );
      return best ? fetchByUrl(best.url) : null;
    },
  };
}
