import { SourceError } from '@chordear/core';
import { parse } from 'node-html-parser';
import { getJson, getText, type HttpOptions } from '../../http';
import { capoFromText } from './capo';
import { assertChordsUrl } from './chordsId';
import { pickBestCandidate } from './markedChords';
import type { ChordsResult, ChordsSearchHit, ChordsSource } from './types';

const BASE_URL = 'https://tavimlekulam.co.il';
const SOURCE_ID = 'tavimlekulam' as const;
const SEARCH_PAGE_SIZE = 10;

interface WpPost {
  link?: unknown;
  title?: { rendered?: unknown };
}

const decode = (html: string): string => parse(`<b>${html}</b>`).text.replace(/\u00a0/g, ' ').trim();

function safeDecodeUri(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Song links look like `/אקורדים/{artist-slug}/{song-slug}/`; the artist name comes from its slug. */
function artistFromLink(link: string): string {
  const segments = new URL(link).pathname.split('/').filter(Boolean);
  return segments.length >= 3 ? safeDecodeUri(segments[1]!).replace(/-/g, ' ').trim() : '';
}

/** Parses the WordPress REST search (`/wp-json/wp/v2/chords?search=`). */
export function parseSearchResults(posts: unknown): ChordsSearchHit[] {
  if (!Array.isArray(posts)) return [];
  const hits: ChordsSearchHit[] = [];
  for (const post of posts as WpPost[]) {
    const link = typeof post?.link === 'string' ? post.link : '';
    const title = typeof post?.title?.rendered === 'string' ? decode(post.title.rendered) : '';
    if (!title || !link.startsWith(`${BASE_URL}/`)) continue;
    hits.push({ url: link, title, artist: artistFromLink(link) });
  }
  return hits;
}

/**
 * The sheet is `div.rechord-song-container`: paragraphs of lines, each chord a `rechord-chord-label` inside the
 * word it is played on, and section names ("בית", "פזמון") as `rechord-section-label`.
 */
export function songHtmlToChordPro(container: string): string[] {
  const text = container
    .replace(/\s*[\r\n]+\s*/g, ' ')
    .replace(/<span\b[^>]*\brechord-section-label\b[^>]*>([\s\S]*?)<\/span>/g, (_, label: string) => `\n{c: ${decode(label)}}\n`)
    .replace(/<span\b[^>]*\brechord-chord-label\b[^>]*>([\s\S]*?)<\/span>/g, (_, chord: string) => `[${decode(chord)}]`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]*>/g, '');
  const out: string[] = [];
  for (const raw of decode(text.replace(/\n/g, '&#10;')).split('\n')) {
    const line = raw.replace(/[ \t]+/g, ' ').replace(/\](?=\[)/g, '] ').trim();
    const previous = out[out.length - 1];
    if (!line && (previous === undefined || previous === '' || previous.startsWith('{c:'))) continue;
    out.push(line);
  }
  while (out[out.length - 1] === '') out.pop();
  return out;
}

export function parseSongPage(html: string, url: string): ChordsResult {
  const start = html.search(/<div\b[^>]*\brechord-song-container\b/);
  const end = start < 0 ? -1 : html.indexOf('</div>', start);
  if (start < 0 || end < 0) throw new SourceError('format-changed', `${SOURCE_ID}: song content not found`);
  const lines = songHtmlToChordPro(html.slice(html.indexOf('>', start) + 1, end));
  if (!lines.some((l) => /\[[^\]]+\]/.test(l))) throw new SourceError('format-changed', `${SOURCE_ID}: no chords in song`);

  const artistHtml = /<a\b[^>]*href="https:\/\/tavimlekulam\.co\.il\/artist\/[^"]*"[^>]*>([^<]+)<\/a>/.exec(html)?.[1];
  const artist = artistHtml ? decode(artistHtml) : artistFromLink(url) || undefined;
  const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1];
  let title = heading ? decode(heading).replace(/^אקורדים לשיר\s+/, '') : '';
  if (title && artist && title.endsWith(` - ${artist}`)) title = title.slice(0, -` - ${artist}`.length).trim();

  const header = [title && `{title: ${title}}`, artist && `{artist: ${artist}}`].filter(Boolean) as string[];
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
  return `${BASE_URL}/wp-json/wp/v2/chords?search=${encodeURIComponent(term.trim())}&per_page=${SEARCH_PAGE_SIZE}&_fields=link,title`;
}

export function createTavimlekulamSource(http: HttpOptions = {}): ChordsSource {
  async function search(term: string): Promise<ChordsSearchHit[]> {
    if (!term.trim()) return [];
    return parseSearchResults(await getJson<unknown>(searchUrl(term), SOURCE_ID, http));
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
      // WordPress matches every word against the title and lyrics, so the artist name would only hide the song.
      const hits = await search(query.title);
      const best = pickBestCandidate(
        hits.map((hit) => ({ item: hit, title: hit.title, artist: hit.artist, popularity: 0 })),
        query,
      );
      return best ? fetchByUrl(best.url) : null;
    },
  };
}
