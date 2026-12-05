import { cleanArtist, cleanSongTitle, detectLang, normalizeText, type SongAlias } from '@chordear/core';
import { encodeChordsId, isAllowedChordsUrl } from './adapters/chords/chordsId';
import { artistMatches, nameSimilarity } from './adapters/chords/match';
import type { ChordsSearchHit, ChordsSource, ChordsSourceId } from './adapters/chords/types';
import type { AliasFinder } from './adapters/lyrics/itunesAliases';
import { searchLrclib, type LrclibTrack } from './adapters/lyrics/lrclib';
import { withTimeout } from './http';
import { cleanLrclibTitle } from './searchService';

export interface CandidatesRequest {
  title: string;
  artist: string;
  durationMs?: number;
}

/** Must match `LyricsCandidate` in web/src/api/types.ts. */
export interface LyricsCandidate {
  /** LRCLIB track id (decimal string); pass back as `lyricsId` to /api/song. */
  id: string;
  source: 'lrclib';
  title: string;
  artist: string;
  durationMs?: number;
  synced: boolean;
}

/** Must match `ChordsCandidate` in web/src/api/types.ts. */
export interface ChordsCandidate {
  /** Opaque; pass back as `chordsId` to /api/song. */
  id: string;
  source: ChordsSourceId;
  title: string;
  artist: string;
  url: string;
  rating?: number;
  votes?: number;
}

export interface CandidatesResponse {
  lyrics: LyricsCandidate[];
  chords: ChordsCandidate[];
}

export type CandidatesFn = (request: CandidatesRequest) => Promise<CandidatesResponse>;

export interface CandidatesDeps {
  chordSources: readonly ChordsSource[];
  /** LRCLIB `/api/search` with the given params. */
  searchLyrics?: (params: Record<string, string>) => Promise<LrclibTrack[]>;
  /** Other names of the song (Hebrew ↔ Latin store names); searched too. */
  findAliases?: AliasFinder;
  /** Deadline for each search request; slower sources are skipped. */
  timeoutMs?: number;
}

export const MAX_LYRICS_CANDIDATES = 8;
export const MAX_CHORDS_CANDIDATES = 12;
const MAX_PER_CHORDS_SOURCE = 5;
const MAX_ALIASES = 2;
const MIN_TITLE_SIMILARITY = 0.35;
const DURATION_MATCH_S = 3;
const DURATION_MISMATCH_S = 15;

/** Best (title, artist) similarity of a hit against the query names and aliases, 0..1, and its title part. */
function nameScore(hit: SongAlias, names: readonly SongAlias[]): { score: number; title: number; artistOk: boolean } {
  let best = { score: 0, title: 0, artistOk: false };
  for (const name of names) {
    const title = nameSimilarity(hit.title, name.title);
    const score = name.artist.trim() ? (title * 2 + nameSimilarity(hit.artist, name.artist)) / 3 : title;
    if (score > best.score) best = { score, title, artistOk: artistMatches(hit.artist, name.artist) };
  }
  return best;
}

/** LRCLIB tracks with lyrics, ranked by name match, synced lyrics and duration fit; identical copies collapsed. */
export function rankLyricsCandidates(
  tracks: readonly LrclibTrack[],
  names: readonly SongAlias[],
  durationMs?: number,
): LyricsCandidate[] {
  const byId = new Map<number, LrclibTrack>();
  for (const t of tracks) if (typeof t.id === 'number' && !byId.has(t.id)) byId.set(t.id, t);
  const scored = [...byId.values()]
    .filter((t) => !t.instrumental && (t.syncedLyrics || t.plainLyrics))
    .map((t) => {
      const match = nameScore({ title: cleanLrclibTitle(t.trackName, t.artistName), artist: t.artistName }, names);
      const diffS = durationMs ? Math.abs(t.duration - durationMs / 1000) : undefined;
      const durationBonus = diffS === undefined ? 0 : diffS <= DURATION_MATCH_S ? 0.2 : diffS > DURATION_MISMATCH_S ? -0.2 : 0;
      return { t, match, score: match.score + (t.syncedLyrics ? 0.15 : 0) + durationBonus };
    })
    .filter((s) => s.match.title >= MIN_TITLE_SIMILARITY)
    .sort((a, b) => b.score - a.score);

  const out: LyricsCandidate[] = [];
  const seen = new Set<string>();
  for (const { t } of scored) {
    const synced = Boolean(t.syncedLyrics);
    const key = `${normalizeText(t.trackName)}|${normalizeText(t.artistName)}|${Math.round(t.duration)}|${synced}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: String(t.id),
      source: 'lrclib',
      title: t.trackName,
      artist: t.artistName,
      ...(t.duration > 0 ? { durationMs: Math.round(t.duration * 1000) } : {}),
      synced,
    });
    if (out.length === MAX_LYRICS_CANDIDATES) break;
  }
  return out;
}

/** Chord sheets of all sources, best per source first, then by match (rating × votes breaks near-ties). */
export function rankChordsCandidates(
  hitsBySource: ReadonlyArray<{ source: ChordsSourceId; hits: readonly ChordsSearchHit[] }>,
  names: readonly SongAlias[],
): ChordsCandidate[] {
  const all: { candidate: ChordsCandidate; score: number }[] = [];
  const seen = new Set<string>();
  for (const { source, hits } of hitsBySource) {
    const scored = hits
      .filter((h) => h.title.trim() && isAllowedChordsUrl(source, h.url))
      .map((h) => {
        const match = nameScore(h, names);
        const popularity = h.votes ? Math.min(1, Math.log10(h.votes + 1) / 3) * ((h.rating ?? 4) / 5) : 0;
        return { h, match, score: match.score - (match.artistOk ? 0 : 0.3) + popularity * 0.1 };
      })
      .filter((s) => s.match.title >= MIN_TITLE_SIMILARITY)
      .sort((a, b) => b.score - a.score);
    let taken = 0;
    for (const { h, score } of scored) {
      if (seen.has(h.url) || taken === MAX_PER_CHORDS_SOURCE) continue;
      seen.add(h.url);
      taken++;
      all.push({
        score,
        candidate: {
          id: encodeChordsId({ source, url: h.url }),
          source,
          title: h.title,
          artist: h.artist,
          url: h.url,
          ...(h.rating !== undefined ? { rating: h.rating } : {}),
          ...(h.votes !== undefined ? { votes: h.votes } : {}),
        },
      });
    }
  }
  return all
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_CHORDS_CANDIDATES)
    .map((s) => s.candidate);
}

const searchTerm = (name: SongAlias) => `${name.title} ${name.artist}`.replace(/\s+/g, ' ').trim();

/**
 * Candidate lyrics (LRCLIB) and chord sheets (every chord site in parallel) for the "pick another version"
 * helper. Also searches the song's other-script names (iTunes aliases). Failed or slow sources are skipped.
 */
export function createCandidatesService(deps: CandidatesDeps): CandidatesFn {
  const timeoutMs = deps.timeoutMs ?? 7000;
  const searchLyrics = deps.searchLyrics ?? ((params) => searchLrclib(params, { timeoutMs }));
  const safe = async <T>(id: string, run: () => Promise<T[]>): Promise<T[]> => {
    try {
      return await withTimeout(timeoutMs, id, () => run());
    } catch {
      return [];
    }
  };

  return async ({ title: rawTitle, artist: rawArtist, durationMs }) => {
    // Search chord sites and LRCLIB by the plain title ("More Than A Woman", not "… (From … Soundtrack)").
    const title = cleanSongTitle(rawTitle);
    const artist = cleanArtist(rawArtist);
    const query: SongAlias = { title, artist };
    const aliasesPromise: Promise<SongAlias[]> = deps.findAliases
      ? deps
          .findAliases({ title, artist, lang: detectLang(`${title} ${artist}`), ...(durationMs ? { durationMs } : {}) })
          .then((a) => a.slice(0, MAX_ALIASES))
          .catch(() => [])
      : Promise.resolve([]);

    const lyricsPromise = (async () => {
      const primary: Record<string, string>[] = artist.trim()
        ? [{ track_name: title, artist_name: artist }, { q: searchTerm(query) }]
        : [{ q: title }];
      const first = Promise.all(primary.map((p) => safe('lrclib', () => searchLyrics(p))));
      const aliases = await aliasesPromise;
      const more = await Promise.all(
        aliases.map((a) => safe('lrclib', () => searchLyrics({ track_name: a.title, artist_name: a.artist }))),
      );
      return [...(await first), ...more].flat();
    })();

    const chordsPromise = Promise.all(
      deps.chordSources.map(async (source) => {
        const search = (term: string) => safe(source.id, () => source.searchCandidates(term));
        const aliasHits = aliasesPromise.then((aliases) => Promise.all(aliases.slice(0, 1).map((a) => search(searchTerm(a)))));
        let hits = await search(searchTerm(query));
        if (hits.length === 0 && artist.trim()) hits = await search(title.trim());
        return { source: source.id, hits: [...hits, ...(await aliasHits).flat()] };
      }),
    );

    const [tracks, chordHits, aliases] = await Promise.all([lyricsPromise, chordsPromise, aliasesPromise]);
    const names = [query, ...aliases];
    return {
      lyrics: rankLyricsCandidates(tracks, names, durationMs),
      chords: rankChordsCandidates(chordHits, names),
    };
  };
}
