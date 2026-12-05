import { SourceError, type SongQuery } from '@chordear/core';
import { HTMLElement, NodeType, parse, type Node } from 'node-html-parser';
import { getJson, getText, type HttpOptions } from '../../http';
import { assertChordsUrl } from './chordsId';
import { markedChordsToChordPro, pickBestCandidate } from './markedChords';
import type { ChordsResult, ChordsSource } from './types';

const SOURCE_ID = 'e-chords' as const;
const BASE_URL = 'https://www.e-chords.com';

export interface EchordsSong {
  ID_MUSICA: number;
  TITULO: string;
  ARTISTA: string;
  COD_TITULO: string;
  COD_ARTISTA: string;
  QT_HITS?: number;
  INSTRUMENTOS?: { SLUG: string }[];
}

function isSong(value: unknown): value is EchordsSong {
  const v = value as EchordsSong;
  return (
    typeof v === 'object' &&
    v !== null &&
    typeof v.TITULO === 'string' &&
    typeof v.ARTISTA === 'string' &&
    typeof v.COD_TITULO === 'string' &&
    typeof v.COD_ARTISTA === 'string'
  );
}

/** Song hits from `/api/search` (the site's own search endpoint); `{ hits: [...] }` or a bare array. */
export function readSearchHits(body: unknown): EchordsSong[] {
  const songs = (body as { songs?: unknown } | null)?.songs;
  const hits = Array.isArray(songs) ? songs : (songs as { hits?: unknown } | undefined)?.hits;
  if (!Array.isArray(hits)) throw new SourceError('format-changed', `${SOURCE_ID}: search songs missing`);
  return hits.filter(isSong);
}

const hasGuitarChords = (song: EchordsSong) => song.INSTRUMENTOS?.some((i) => i.SLUG === 'chords') ?? false;
const baseTitle = (title: string) => title.replace(/\s*\(ver\.?\s*\d+\)\s*$/i, '');

/** Best guitar-chords version: closest title/artist first (ignoring "(ver. 2)"), then most viewed. */
export function pickBestSong(songs: EchordsSong[], query: SongQuery): EchordsSong | null {
  return pickBestCandidate(
    songs
      .filter(hasGuitarChords)
      .map((s) => ({ item: s, title: baseTitle(s.TITULO), artist: s.ARTISTA, popularity: s.QT_HITS ?? 0 })),
    query,
  );
}

export const songUrl = (song: EchordsSong) => `${BASE_URL}/chords/${song.COD_ARTISTA}/${song.COD_TITULO}`;

function isChordElement(el: HTMLElement): boolean {
  return el.hasAttribute('data-chord') || el.classList.contains('chords-tag') || el.tagName === 'B';
}

/** Flattens a chord `<pre>` into plain text with `[ch]X[/ch]` markers around chord elements. */
function preToMarkedText(node: Node): string {
  if (node.nodeType === NodeType.TEXT_NODE) return node.text;
  if (!(node instanceof HTMLElement)) return '';
  if (node.tagName === 'BR') return '\n';
  if (isChordElement(node)) return `[ch]${node.text}[/ch]`;
  return node.childNodes.map(preToMarkedText).join('');
}

function metadataField(html: string, field: string): string | undefined {
  const m = new RegExp(`["']?${field}["']?\\s*:\\s*["']?([^"',}]*)`).exec(html);
  const value = m?.[1]?.trim();
  return value && value !== 'null' ? value : undefined;
}

/** Parses an e-chords song page (`.component-song-show-chord-content pre` with chord spans). */
export function parseSongPage(html: string): { chordPro: string; key?: string; capo?: number } {
  // `pre` must be parsed as markup (node-html-parser treats it as raw text by default).
  const root = parse(html, { blockTextElements: { script: true, noscript: true, style: true } });
  const pres = root.querySelectorAll('.component-song-show-chord-content pre, pre#core, #core pre');
  if (pres.length === 0) throw new SourceError('format-changed', `${SOURCE_ID}: chord <pre> not found`);
  const content = [...new Set(pres)].map(preToMarkedText).join('\n');
  if (!content.includes('[ch]')) throw new SourceError('format-changed', `${SOURCE_ID}: no chords in <pre>`);

  const key = metadataField(html, 'CHORDS_KEY');
  const capo = Number.parseInt(metadataField(html, 'CAPO') ?? '', 10);
  return {
    chordPro: markedChordsToChordPro(content),
    ...(key ? { key } : {}),
    ...(capo > 0 ? { capo } : {}),
  };
}

/**
 * E-Chords. Note: the site sits behind a Cloudflare managed challenge that blocks server-side
 * requests (HTTP 403 → SourceError 'rate-limited'), so in practice this source rarely answers.
 */
export function createEchordsSource(http: HttpOptions = {}): ChordsSource {
  async function searchSongs(q: string): Promise<EchordsSong[]> {
    const body = await getJson<unknown>(`${BASE_URL}/api/search?${new URLSearchParams({ q })}`, SOURCE_ID, http);
    return body === null ? [] : readSearchHits(body);
  }

  async function fetchByUrl(url: string): Promise<Omit<ChordsResult, 'title' | 'artist'> | null> {
    assertChordsUrl(SOURCE_ID, url);
    const html = await getText(url, SOURCE_ID, http);
    return html === null ? null : { ...parseSongPage(html), url };
  }

  return {
    id: SOURCE_ID,
    langs: ['en'],
    async searchCandidates(query) {
      return (await searchSongs(query))
        .filter(hasGuitarChords)
        .map((s) => ({ title: baseTitle(s.TITULO), artist: s.ARTISTA, url: songUrl(s) }));
    },
    fetchByUrl,
    async fetch(query) {
      const best = pickBestSong(await searchSongs(`${query.artist} ${query.title}`), query);
      if (!best) return null;
      const result = await fetchByUrl(songUrl(best));
      return result && { ...result, title: baseTitle(best.TITULO), artist: best.ARTISTA };
    },
  };
}
