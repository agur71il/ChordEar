import { containsHebrew, isChord, SourceError, type SongQuery } from '@chordear/core';
import { parse, type HTMLElement } from 'node-html-parser';
import { getText, type HttpOptions } from '../../http';
import { capoFromText } from './capo';
import { assertChordsUrl } from './chordsId';
import { artistMatches, isMedley, nameSimilarity } from './match';
import type { ChordsResult, ChordsSource } from './types';

const BASE_URL = 'https://www.tab4u.com/';
const SOURCE_ID = 'tab4u' as const;
const MIN_TITLE_SIMILARITY = 0.5;

export interface Tab4uHit {
  url: string;
  title: string;
  artist: string;
}

/** Decodes entities, drops collapsible HTML whitespace at the edges and turns &nbsp; into plain spaces. */
function cellText(el: HTMLElement): string {
  return el.text.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '').replace(/\u00a0/g, ' ');
}

function decodeEntities(html: string): string {
  return parse(`<b>${html}</b>`).text.trim();
}

/**
 * Search results are scraped with a regex: the result rows contain unbalanced markup
 * (an unclosed rating <span>) that makes the HTML parser drop the first rows.
 */
export function parseSearchResults(html: string): Tab4uHit[] {
  const hits: Tab4uHit[] = [];
  const anchor = /<a\b([^>]*\bclass="[^"]*\bruSongLink\b[^"]*"[^>]*)>([\s\S]*?)<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = anchor.exec(html))) {
    const href = /\bhref="([^"]+)"/.exec(m[1]!)?.[1];
    const title = /class="sNameI19"[^>]*>([\s\S]*?)<\/div>/.exec(m[2]!)?.[1];
    const artist = /class="aNameI19"[^>]*>([\s\S]*?)<\/div>/.exec(m[2]!)?.[1];
    if (!href || !title) continue;
    hits.push({
      url: new URL(decodeEntities(href), BASE_URL).toString(),
      title: decodeEntities(title).replace(/\s*\/\s*$/, ''),
      artist: artist ? decodeEntities(artist) : '',
    });
  }
  return hits;
}

export function pickBestHit(hits: Tab4uHit[], query: SongQuery): Tab4uHit | null {
  const scored = hits
    .map((hit) => ({ hit, title: nameSimilarity(hit.title, query.title), artist: nameSimilarity(hit.artist, query.artist) }))
    .filter((s) => s.title >= MIN_TITLE_SIMILARITY && artistMatches(s.hit.artist, query.artist) && !isMedley(s.hit.title, s.hit.artist, query.title))
    .sort((a, b) => b.title * 2 + b.artist - (a.title * 2 + a.artist));
  return scored[0]?.hit ?? null;
}

interface PlacedToken {
  text: string;
  column: number;
}

function tokens(line: string): PlacedToken[] {
  return [...line.matchAll(/\S+/g)].map((m) => ({ text: m[0], column: m.index }));
}

/**
 * Chord rows are monospace, `direction: ltr` and right-aligned (`.chords`) or left-aligned (`.chords_en`).
 * Hebrew lyric rows are RTL and right-aligned, so lyric index i sits i columns from the right edge,
 * which lines up with the chord whose right end is i columns from the right edge of the chord row.
 */
function mergeChordRow(chordRow: string, lyric: string, rightAligned: boolean, chordNames: Set<string>): string {
  const width = chordRow.length;
  const rtl = containsHebrew(lyric);
  const inserts = tokens(chordRow)
    .filter((t) => chordNames.has(t.text) || isChord(t.text))
    .map(({ text, column }) => {
      let index: number;
      if (!rightAligned) index = column;
      else if (rtl) index = width - column - text.length;
      else index = lyric.length - width + column;
      return { chord: text, index: Math.max(0, Math.min(lyric.length, index)) };
    });
  // Insert from the end so earlier indexes stay valid; stable for equal indexes keeps reading order.
  inserts.sort((a, b) => b.index - a.index);
  let result = lyric;
  for (const { chord, index } of inserts) result = `${result.slice(0, index)}[${chord}]${result.slice(index)}`;
  return result.trim();
}

function chordOnlyLine(chordRow: string, chordNames: Set<string>): string {
  return tokens(chordRow)
    .map((t) => (chordNames.has(t.text) || isChord(t.text) ? `[${t.text}]` : t.text))
    .join(' ');
}

const SECTION_HEADER = /^([^:]{1,30}):$/;
// Chord diagram legend such as "B9b: x2121x".
const CHORD_DIAGRAM = /^\S+:\s+[x\d]{4,7}$/i;

function isChordCell(td: HTMLElement): boolean {
  return td.classList.contains('chords') || td.classList.contains('chords_en');
}

function isLyricCell(td: HTMLElement): boolean {
  return td.classList.contains('song') || td.classList.contains('song_en');
}

/** Converts the song body (tables of chord rows above lyric rows) to ChordPro lines. */
export function songTablesToChordPro(container: HTMLElement): string[] {
  const out: string[] = [];
  for (const table of container.querySelectorAll('table')) {
    const cells = table.querySelectorAll('td').filter((td) => isChordCell(td) || isLyricCell(td));
    const block: string[] = [];
    for (let i = 0; i < cells.length; i++) {
      const td = cells[i]!;
      const text = cellText(td);
      if (isChordCell(td)) {
        const chordNames = new Set(td.querySelectorAll('span').map((s) => s.text.trim()).filter(Boolean));
        const next = cells[i + 1];
        const nextText = next && isLyricCell(next) ? cellText(next) : '';
        if (nextText.trim() && !SECTION_HEADER.test(nextText.trim())) {
          block.push(mergeChordRow(text, nextText, td.classList.contains('chords'), chordNames));
          i++;
        } else if (text.trim()) {
          block.push(chordOnlyLine(text, chordNames));
        }
        continue;
      }
      const line = text.trim().replace(/\s+/g, ' ');
      if (!line || CHORD_DIAGRAM.test(line)) continue;
      const header = SECTION_HEADER.exec(line);
      block.push(header ? `{c: ${header[1]!.trim()}}` : line);
    }
    if (block.length) out.push(...(out.length ? [''] : []), ...block);
  }
  return out;
}

export function parseSongPage(html: string, url: string): ChordsResult {
  const root = parse(html);
  const container = root.querySelector('#songContentTPL');
  if (!container) throw new SourceError('format-changed', `${SOURCE_ID}: song body not found`);
  const lines = songTablesToChordPro(container);
  if (!lines.some((l) => l.includes('['))) throw new SourceError('format-changed', `${SOURCE_ID}: no chords in song body`);

  const title = root.querySelector('.songNameInH1')?.text.trim() || undefined;
  const artist = root.querySelector('a.artistTitle')?.text.trim() || undefined;
  const header = [title && `{title: ${title}}`, artist && `{artist: ${artist}}`].filter(Boolean) as string[];
  // Tab4U has no capo field; editors write it as a line in the song body ("Capo on the second fret", "קאפו 2").
  const capo = capoFromText(lines.join('\n'));
  return {
    chordPro: [...header, ...lines].join('\n'),
    url,
    ...(title ? { title } : {}),
    ...(artist ? { artist } : {}),
    ...(capo ? { capo } : {}),
  };
}

/** Song pages answer slowly (9.7 s measured from the server on 2026-12-07); search pages within a second. */
export const SONG_PAGE_TIMEOUT_MS = 20_000;

export function createTab4uSource(http: HttpOptions = {}): ChordsSource {
  const pageHttp: HttpOptions = { timeoutMs: SONG_PAGE_TIMEOUT_MS, ...http };
  async function search(q: string): Promise<Tab4uHit[]> {
    const params = new URLSearchParams({ tab: 'songs', q });
    const html = await getText(`${BASE_URL}resultsSimple?${params}`, SOURCE_ID, http);
    if (!html) return [];
    const hits = parseSearchResults(html);
    // Every real results page (even an empty one) has the results block; anything else is a block / challenge page.
    if (hits.length === 0 && !html.includes('searchResult')) {
      const title = /<title>([^<]{0,80})/i.exec(html)?.[1]?.trim() ?? '';
      throw new SourceError('rate-limited', `${SOURCE_ID}: unexpected search page (${html.length} bytes, "${title}")`);
    }
    return hits;
  }

  async function fetchByUrl(url: string): Promise<ChordsResult | null> {
    assertChordsUrl(SOURCE_ID, url);
    const html = await getText(url, SOURCE_ID, pageHttp);
    return html ? parseSongPage(html, url) : null;
  }

  return {
    id: SOURCE_ID,
    langs: ['he', 'en'],
    searchCandidates: search,
    fetchByUrl,
    async fetch(query) {
      const queries = [`${query.title} ${query.artist}`.trim(), query.title.trim()];
      let best: Tab4uHit | null = null;
      for (const q of new Set(queries)) {
        best = pickBestHit(await search(q), query);
        if (best) break;
      }
      if (!best) return null;
      return fetchByUrl(best.url);
    },
  };
}
