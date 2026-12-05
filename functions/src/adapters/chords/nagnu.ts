import { SourceError, type SongQuery } from '@chordear/core';
import { getText, type HttpOptions } from '../../http';
import { capoFromText } from './capo';
import { assertChordsUrl } from './chordsId';
import { artistMatches, isMedley, nameSimilarity } from './match';
import type { ChordsResult, ChordsSource } from './types';

const BASE_URL = 'https://www.nagnu.co.il';
const SOURCE_ID = 'nagnu' as const;
const MIN_TITLE_SIMILARITY = 0.5;
const ARTISTS_SEGMENT = 'אומנים';
const CHORDS_SEGMENT = 'אקורדים';
const SEARCH_SEGMENT = 'חיפוש';

export interface NagnuHit {
  url: string;
  title: string;
  artist: string;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function safeDecodeUri(text: string): string | null {
  try {
    return decodeURIComponent(text);
  } catch {
    return null;
  }
}

/** Song links look like `/אומנים/{artist}/{song}/אקורדים` with `_` for spaces. */
export function parseSearchResults(html: string): NagnuHit[] {
  const hits = new Map<string, NagnuHit>();
  for (const m of html.matchAll(/\bhref="(\/[^"?#]+)"/g)) {
    const href = decodeEntities(m[1]!);
    const parts = safeDecodeUri(href)?.split('/');
    if (!parts || parts.length !== 5 || parts[1] !== ARTISTS_SEGMENT || parts[4] !== CHORDS_SEGMENT) continue;
    const url = new URL(href, BASE_URL).toString();
    if (hits.has(url)) continue;
    hits.set(url, { url, artist: parts[2]!.replace(/_/g, ' '), title: parts[3]!.replace(/_/g, ' ') });
  }
  return [...hits.values()];
}

export function pickBestHit(hits: NagnuHit[], query: SongQuery): NagnuHit | null {
  const scored = hits
    .map((hit) => ({ hit, title: nameSimilarity(hit.title, query.title), artist: nameSimilarity(hit.artist, query.artist) }))
    .filter((s) => s.title >= MIN_TITLE_SIMILARITY && artistMatches(s.hit.artist, query.artist) && !isMedley(s.hit.title, s.hit.artist, query.title))
    .sort((a, b) => b.title * 2 + b.artist - (a.title * 2 + a.artist));
  return scored[0]?.hit ?? null;
}

// --- Qwik state -----------------------------------------------------------------------------
// The page is a Qwik app; the full chord sheet is only reliably present in the serialized
// `<script type="qwik/state">` (the SSR markup sometimes renders skeletons instead of chords).
// The state is a flat array of (typeId, value) pairs. Containers nest the same pair encoding:
// arrays as [t, v, t, v, ...] and objects as [keyT, key, valT, val, ...].

type Raw = [number, unknown];

const TYPE_PLAIN = 0;
const TYPE_REF = 1;
const TYPE_CONSTANT = 3;
const TYPE_ARRAY = 4;
const TYPE_OBJECT = 5;
const CONSTANTS: unknown[] = [undefined, null, true, false, '', [], {}];
const MAX_DEPTH = 200;

class QwikState {
  constructor(private readonly roots: unknown[]) {}

  root(index: number, depth: number): Raw {
    return this.deref(this.roots[index * 2] as number, this.roots[index * 2 + 1], depth + 1);
  }

  /** Resolves root refs: a number is a root index, a string is "root child child ..." into containers. */
  deref(type: number, value: unknown, depth = 0): Raw {
    if (depth > MAX_DEPTH) throw new Error('qwik state: reference too deep');
    if (type !== TYPE_REF) return [type, value];
    if (typeof value === 'number') return this.root(value, depth);
    const [rootIndex, ...path] = String(value).split(' ').map(Number);
    let current = this.root(rootIndex!, depth);
    for (const child of path) {
      const items = current[1];
      if (!Array.isArray(items)) throw new Error('qwik state: bad reference path');
      current = this.deref(items[child * 2] as number, items[child * 2 + 1], depth + 1);
    }
    return current;
  }

  decode(type: number, value: unknown, depth = 0): unknown {
    if (depth > MAX_DEPTH) throw new Error('qwik state: value too deep');
    const [t, v] = this.deref(type, value, depth);
    switch (t) {
      case TYPE_PLAIN:
        return v;
      case TYPE_CONSTANT:
        return CONSTANTS[v as number];
      case TYPE_ARRAY: {
        const items = v as unknown[];
        const out: unknown[] = [];
        for (let i = 0; i < items.length; i += 2) out.push(this.decode(items[i] as number, items[i + 1], depth + 1));
        return out;
      }
      case TYPE_OBJECT: {
        const items = v as unknown[];
        const out: Record<string, unknown> = {};
        for (let i = 0; i < items.length; i += 4) {
          const key = this.decode(items[i] as number, items[i + 1], depth + 1);
          out[String(key)] = this.decode(items[i + 2] as number, items[i + 3], depth + 1);
        }
        return out;
      }
      default:
        return undefined;
    }
  }

  /** Finds the first object property `key` (anywhere in the state) whose decoded value passes `accept`. */
  findProperty<T>(key: string, accept: (value: unknown) => value is T): T | null {
    const seen = new Set<unknown>();
    const visit = (type: number, value: unknown): T | null => {
      // Other Qwik wrapper types (stores, signals, ...) also hold nested (type, value) pairs.
      if (type === TYPE_PLAIN || !Array.isArray(value) || seen.has(value)) return null;
      seen.add(value);
      if (type === TYPE_OBJECT) {
        for (let i = 0; i + 3 < value.length; i += 4) {
          const [kt, kv] = this.deref(value[i] as number, value[i + 1]);
          if (kt === TYPE_PLAIN && kv === key) {
            const decoded = this.decode(value[i + 2] as number, value[i + 3]);
            if (accept(decoded)) return decoded;
          }
        }
      }
      for (let i = 0; i + 1 < value.length; i += 2) {
        const found = visit(value[i] as number, value[i + 1]);
        if (found) return found;
      }
      return null;
    };
    for (let i = 0; i + 1 < this.roots.length; i += 2) {
      const found = visit(this.roots[i] as number, this.roots[i + 1]);
      if (found) return found;
    }
    return null;
  }
}

/** One content item: a lyric word (`ly`) with chords at character offsets, or an instrumental chord row (`ins`). */
export interface NagnuItem {
  k: string;
  i: number;
  w?: string;
  c?: string[];
  p?: number[];
  /** Present on the first word of a stanza. */
  s?: string;
  /** Set when the chord comes after the last word of the line. */
  t?: number;
}

interface NagnuContent {
  b: NagnuItem[];
}

function isContent(value: unknown): value is NagnuContent {
  const b = (value as NagnuContent | null)?.b;
  return Array.isArray(b) && b.length > 0 && b.every((x) => typeof x?.k === 'string' && typeof x.i === 'number');
}

function readContent(html: string): NagnuContent | null {
  const script = /<script\b[^>]*type="qwik\/state"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  if (!script) return null;
  try {
    const roots = JSON.parse(script[1]!) as unknown;
    return Array.isArray(roots) ? new QwikState(roots).findProperty('content', isContent) : null;
  } catch {
    return null;
  }
}

function wordWithChords(item: NagnuItem): string {
  const word = item.w ?? '';
  const inserts = (item.c ?? []).map((chord, j) => ({
    chord,
    index: Math.max(0, Math.min(word.length, item.p?.[j] ?? (item.t ? word.length : 0))),
  }));
  let result = word;
  for (const { chord, index } of inserts.sort((a, b) => b.index - a.index)) {
    result = `${result.slice(0, index)}[${chord}]${result.slice(index)}`;
  }
  return result;
}

/** Builds ChordPro straight from the structured words, so RTL chord placement is exact. */
export function contentToChordPro(content: NagnuContent): string[] {
  const lines = new Map<number, NagnuItem[]>();
  for (const item of content.b) {
    const line = lines.get(item.i) ?? [];
    line.push(item);
    lines.set(item.i, line);
  }
  const out: string[] = [];
  for (const index of [...lines.keys()].sort((a, b) => a - b)) {
    const items = lines.get(index)!;
    const words: string[] = [];
    for (const item of items) {
      if (item.k === 'ly') words.push(wordWithChords(item));
      else if (item.k === 'ins') words.push(...(item.c ?? []).map((c) => `[${c}]`));
      else if (item.w?.trim()) words.push(`{c: ${item.w.trim()}}`);
    }
    const text = words.filter(Boolean).join(' ').trim();
    if (!text) continue;
    const stanzaStart = items.some((x) => x.s) || items[0]!.k === 'ins';
    if (out.length && stanzaStart && out[out.length - 1] !== '') out.push('');
    out.push(text);
    if (items[0]!.k === 'ins') out.push('');
  }
  while (out[out.length - 1] === '') out.pop();
  return out;
}

function readMeta(html: string): { title?: string; artist?: string } {
  for (const m of html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const data = JSON.parse(m[1]!) as { name?: unknown; recordedAs?: { byArtist?: { name?: unknown } } };
      const title = typeof data.name === 'string' ? data.name : undefined;
      const artist = data.recordedAs?.byArtist?.name;
      if (title) return { title, ...(typeof artist === 'string' ? { artist } : {}) };
    } catch {
      // Ignore unrelated or malformed JSON-LD blocks.
    }
  }
  return {};
}

export function parseSongPage(html: string, url: string): ChordsResult {
  const content = readContent(html);
  if (!content) throw new SourceError('format-changed', `${SOURCE_ID}: song content not found`);
  const lines = contentToChordPro(content);
  if (!lines.some((l) => l.includes('['))) throw new SourceError('format-changed', `${SOURCE_ID}: no chords in song`);
  const { title, artist } = readMeta(html);
  const header = [title && `{title: ${title}}`, artist && `{artist: ${artist}}`].filter(Boolean) as string[];
  // No capo field in Nagnu's data; a comment/section line may say "קאפו 2".
  const capo = capoFromText(lines.join('\n'));
  return {
    chordPro: [...header, ...lines].join('\n'),
    url,
    ...(title ? { title } : {}),
    ...(artist ? { artist } : {}),
    ...(capo ? { capo } : {}),
  };
}

function searchUrl(term: string): string {
  const slug = term.trim().replace(/\s+/g, '_');
  return `${BASE_URL}/${encodeURIComponent(SEARCH_SEGMENT)}/${encodeURIComponent(slug)}`;
}

export function createNagnuSource(http: HttpOptions = {}): ChordsSource {
  async function search(term: string): Promise<NagnuHit[]> {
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
    langs: ['he'],
    searchCandidates: search,
    fetchByUrl,
    async fetch(query) {
      const terms = new Set([`${query.title} ${query.artist}`.trim(), query.title.trim()]);
      let best: NagnuHit | null = null;
      for (const term of terms) {
        best = pickBestHit(await search(term), query);
        if (best) break;
      }
      if (!best) return null;
      return fetchByUrl(best.url);
    },
  };
}
