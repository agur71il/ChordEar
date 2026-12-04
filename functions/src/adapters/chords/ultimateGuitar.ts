import { SourceError, type SongQuery, type Source } from '@chordear/core';
import { parse } from 'node-html-parser';
import { getText, type HttpOptions } from '../../http';
import { markedChordsToChordPro, pickBestCandidate } from './markedChords';
import type { ChordsResult } from './types';

const SOURCE_ID = 'ultimate-guitar';
const SEARCH_URL = 'https://www.ultimate-guitar.com/search.php';

export interface UgSearchResult {
  id?: number;
  song_name: string;
  artist_name: string;
  /** 'Chords', 'Tabs', 'Bass Tabs', … (missing for official/Pro entries). */
  type?: string;
  rating?: number;
  votes?: number;
  tab_url: string;
}

interface UgTabMeta {
  capo?: number | string;
  tonality?: string;
}

/** Reads the JSON that UG pages embed in `<div class="js-store" data-content="…">`. */
export function readJsStore(html: string): unknown {
  const raw = parse(html).querySelector('.js-store')?.getAttribute('data-content');
  if (!raw) throw new SourceError('format-changed', `${SOURCE_ID}: js-store not found`);
  try {
    return JSON.parse(raw);
  } catch (cause) {
    throw new SourceError('format-changed', `${SOURCE_ID}: invalid js-store JSON`, { cause });
  }
}

function pageData(store: unknown): Record<string, unknown> {
  const data = (store as { store?: { page?: { data?: unknown } } } | null)?.store?.page?.data;
  if (typeof data !== 'object' || data === null) {
    throw new SourceError('format-changed', `${SOURCE_ID}: store.page.data missing`);
  }
  return data as Record<string, unknown>;
}

function isSearchResult(value: unknown): value is UgSearchResult {
  const v = value as UgSearchResult;
  return typeof v === 'object' && v !== null && typeof v.song_name === 'string' && typeof v.tab_url === 'string';
}

/** Rating weighted by how many people voted. */
export function versionQuality(result: UgSearchResult): number {
  return (result.rating ?? 0) * Math.log((result.votes ?? 0) + 1);
}

/** Best "Chords" version: closest title/artist first, then highest rating × log(votes + 1). */
export function pickBestVersion(results: UgSearchResult[], query: SongQuery): UgSearchResult | null {
  return pickBestCandidate(
    results
      .filter((r) => r.type === 'Chords')
      .map((r) => ({ item: r, title: r.song_name, artist: r.artist_name, popularity: versionQuality(r) })),
    query,
  );
}

function parseCapo(value: unknown): number | undefined {
  const capo = typeof value === 'string' ? Number.parseInt(value, 10) : value;
  return typeof capo === 'number' && Number.isFinite(capo) && capo > 0 ? capo : undefined;
}

export function createUltimateGuitarSource(http: HttpOptions = {}): Source<ChordsResult> {
  return {
    id: SOURCE_ID,
    langs: ['en'],
    async fetch(query) {
      const params = new URLSearchParams({ search_type: 'title', value: `${query.artist} ${query.title}` });
      const searchHtml = await getText(`${SEARCH_URL}?${params}`, SOURCE_ID, http);
      if (searchHtml === null) return null;

      const results = pageData(readJsStore(searchHtml)).results;
      if (!Array.isArray(results)) throw new SourceError('format-changed', `${SOURCE_ID}: search results missing`);
      const best = pickBestVersion(results.filter(isSearchResult), query);
      if (!best) return null;

      const tabHtml = await getText(best.tab_url, SOURCE_ID, http);
      if (tabHtml === null) return null;
      const data = pageData(readJsStore(tabHtml));
      const tabView = data.tab_view as { wiki_tab?: { content?: unknown }; meta?: UgTabMeta } | undefined;
      const content = tabView?.wiki_tab?.content;
      if (typeof content !== 'string') throw new SourceError('format-changed', `${SOURCE_ID}: tab content missing`);

      const chordPro = markedChordsToChordPro(content);
      if (!chordPro) return null;
      const tab = data.tab as { song_name?: string; artist_name?: string } | undefined;
      const meta = tabView?.meta ?? {};
      const key = typeof meta.tonality === 'string' && meta.tonality ? meta.tonality : undefined;
      const capo = parseCapo(meta.capo);
      return {
        chordPro,
        url: best.tab_url,
        title: tab?.song_name ?? best.song_name,
        artist: tab?.artist_name ?? best.artist_name,
        ...(key ? { key } : {}),
        ...(capo ? { capo } : {}),
      };
    },
  };
}
