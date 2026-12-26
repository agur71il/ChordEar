import { normalizeText, similarity, SourceError } from '@chordear/core';
import { parse } from 'node-html-parser';
import { getText, type HttpOptions } from '../../http';
import { NotSentError } from '../../hostLimiter';
import { assertChordsUrl } from './chordsId';
import { pickBestCandidate } from './markedChords';
import type { ChordsResult, ChordsSearchHit, ChordsSource } from './types';

const BASE_URL = 'https://unichord.co.il';
const SOURCE_ID = 'unichord' as const;
/** The home page lists the whole catalog (~1,500 songs, ~1.6 MB): fetched at most once a day per server. */
export const INDEX_TTL_MS = 24 * 60 * 60 * 1000;
/** After a failed index load, wait before asking the site again. */
const INDEX_RETRY_MS = 10 * 60 * 1000;
const MAX_SEARCH_HITS = 10;
const MIN_SEARCH_SCORE = 0.6;

const decode = (html: string): string => parse(`<b>${html}</b>`).text.replace(/\u00a0/g, ' ').trim();

/** Catalog entries are `<li><a href=".../shirim/{slug}/">{title} – {artist}</a></li>`, repeated in several lists. */
export function parseIndex(html: string): ChordsSearchHit[] {
  const hits = new Map<string, ChordsSearchHit>();
  for (const m of html.matchAll(/<li><a href="(https:\/\/unichord\.co\.il\/shirim\/[^"]+)">([^<]+)<\/a><\/li>/g)) {
    const url = m[1]!;
    const text = decode(m[2]!);
    const dash = text.lastIndexOf(' – ');
    const hit = dash > 0 ? { url, title: text.slice(0, dash).trim(), artist: text.slice(dash + 3).trim() } : { url, title: text, artist: '' };
    if (hit.title && (!hits.has(url) || (hit.artist && !hits.get(url)!.artist))) hits.set(url, hit);
  }
  return [...hits.values()];
}

/** Free-text match of a catalog entry: the query against the title, or against "title artist" in either order. */
function searchScore(hit: ChordsSearchHit, query: string): number {
  const q = normalizeText(query);
  const title = normalizeText(hit.title);
  const both = normalizeText(`${hit.title} ${hit.artist}`);
  if (!q) return 0;
  if (` ${both} `.includes(` ${q} `)) return 1;
  return Math.max(similarity(q, title), similarity(q, both), similarity(q, normalizeText(`${hit.artist} ${hit.title}`)));
}

export function searchIndex(index: ChordsSearchHit[], query: string): ChordsSearchHit[] {
  return index
    .map((hit) => ({ hit, score: searchScore(hit, query) }))
    .filter((s) => s.score >= MIN_SEARCH_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SEARCH_HITS)
    .map((s) => s.hit);
}

function wordToChordPro(group: string): string {
  const chordOf = (html: string) =>
    /<span\b[^>]*class='achord-chord'[^>]*>([^<]*)<\/span>/.exec(html)?.[1];
  const segments = [...group.matchAll(/<span class='achord-seg'>([^<]*)(<span\b[^>]*>[^<]*<\/span>)?<\/span>/g)];
  if (segments.length > 0) {
    // A chord inside a word: each segment carries the chord played on it.
    return segments.map((s) => {
      const chord = s[2] ? chordOf(s[2]) : undefined;
      return `${chord ? `[${decode(chord)}]` : ''}${decode(s[1]!)}`;
    }).join('');
  }
  const chord = chordOf(group);
  const lyrics = /<span class='achord-lyrics'>([^<]*)<\/span>/.exec(group)?.[1] ?? '';
  return `${chord ? `[${decode(chord)}]` : ''}${decode(lyrics)}`;
}

/** Builds ChordPro from the "normal" version (the page also has an "easy" one): lines → word groups → chord + lyrics. */
export function versionToChordPro(version: string): string[] {
  const out: string[] = [];
  const lines = version.split(/<div class='achord-line\b/).slice(1);
  for (const line of lines) {
    if (/^[^']*\bachord-gap\b/.test(line)) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      continue;
    }
    const words = line.split(/<span class='achord-word-group\b/).slice(1).map(wordToChordPro).filter(Boolean);
    const text = words.join(' ').replace(/\s+/g, ' ').trim();
    if (text) out.push(text);
  }
  while (out[out.length - 1] === '') out.pop();
  return out;
}

export function parseSongPage(html: string, url: string): ChordsResult {
  const start = html.search(/<div class="achord-version" data-version="normal">/);
  if (start < 0) throw new SourceError('format-changed', `${SOURCE_ID}: song has no chords version`);
  const next = html.indexOf('<div class="achord-version"', start + 1);
  const end = next > 0 ? next : html.indexOf('</div></div>', start);
  const lines = versionToChordPro(html.slice(start, end > 0 ? end : undefined));
  if (!lines.some((l) => /\[[^\]]+\]/.test(l))) throw new SourceError('format-changed', `${SOURCE_ID}: no chords in song`);

  const titleHtml = /<h1 class="achord-title">([\s\S]*?)<\/h1>/.exec(html)?.[1];
  const artistHtml = /<h2 class="achord-performer">([\s\S]*?)<\/h2>/.exec(html)?.[1];
  const title = titleHtml ? decode(titleHtml) : '';
  const artist = artistHtml ? decode(artistHtml) : '';
  const capo = Number(/\bdata-base-capo="(\d+)"/.exec(html)?.[1] ?? 0);
  const header = [title && `{title: ${title}}`, artist && `{artist: ${artist}}`].filter(Boolean) as string[];
  return {
    chordPro: [...header, ...lines].join('\n'),
    url,
    ...(title ? { title } : {}),
    ...(artist ? { artist } : {}),
    ...(capo > 0 && capo < 12 ? { capo } : {}),
  };
}

export interface UnichordOptions extends HttpOptions {
  now?: () => number;
}

export function createUnichordSource(options: UnichordOptions = {}): ChordsSource {
  const { now = Date.now, ...http } = options;
  let index: { at: number; hits: ChordsSearchHit[] } | null = null;
  let loading: Promise<ChordsSearchHit[]> | null = null;
  let failedAt = -Infinity;

  /** One shared request at a time; a stale index is still used while the site is down. */
  async function loadIndex(): Promise<ChordsSearchHit[]> {
    if (index && now() - index.at < INDEX_TTL_MS) return index.hits;
    if (now() - failedAt < INDEX_RETRY_MS) {
      if (index) return index.hits;
      // No request is sent: the remembered failure must not count against the site again.
      throw new NotSentError(`${SOURCE_ID}: catalog recently unavailable`);
    }
    loading ??= (async () => {
      try {
        const hits = parseIndex((await getText(`${BASE_URL}/`, SOURCE_ID, { timeoutMs: 15000, ...http })) ?? '');
        if (hits.length === 0) throw new SourceError('format-changed', `${SOURCE_ID}: catalog not found`);
        index = { at: now(), hits };
        return hits;
      } catch (error) {
        failedAt = now();
        if (index) return index.hits;
        throw error;
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  async function fetchByUrl(url: string): Promise<ChordsResult | null> {
    assertChordsUrl(SOURCE_ID, url);
    const html = await getText(url, SOURCE_ID, http);
    return html ? parseSongPage(html, url) : null;
  }

  return {
    id: SOURCE_ID,
    langs: ['he'],
    searchCandidates: async (query) => searchIndex(await loadIndex(), query),
    fetchByUrl,
    async fetch(query) {
      const best = pickBestCandidate(
        (await loadIndex()).map((hit) => ({ item: hit, title: hit.title, artist: hit.artist, popularity: 0 })),
        query,
      );
      return best ? fetchByUrl(best.url) : null;
    },
  };
}
