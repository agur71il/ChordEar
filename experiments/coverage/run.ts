/**
 * Source-coverage experiment (EXP-05, EXP-07..EXP-10): runs the real adapters against tests/fixtures/songs.json.
 *
 *   npx tsx experiments/coverage/run.ts                 # full run (~250 requests, ~10 min)
 *   npx tsx experiments/coverage/run.ts --only=he-01,en-02
 *   npx tsx experiments/coverage/run.ts --report-only   # rebuild RESULTS.md from results.json
 *
 * Only booleans / counts / URLs / matched metadata are stored – never lyrics or chord text.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { alignChordsToLyrics, normalizeText, parseChordPro, similarity, SourceError, type LyricLine, type SongQuery, type Source } from '@chordear/core';
import { createLrclibSource, type LyricsResult } from '../../functions/src/adapters/lyrics/lrclib';
import { createTab4uSource } from '../../functions/src/adapters/chords/tab4u';
import { createNagnuSource } from '../../functions/src/adapters/chords/nagnu';
import { createUltimateGuitarSource } from '../../functions/src/adapters/chords/ultimateGuitar';
import { createEchordsSource } from '../../functions/src/adapters/chords/echords';
import type { ChordsResult } from '../../functions/src/adapters/chords/types';
import { USER_AGENT, type FetchFn } from '../../functions/src/http';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const RESULTS_JSON = resolve(HERE, 'results.json');
const RESULTS_MD = resolve(HERE, 'RESULTS.md');

const DELAY_MS = 1500; // minimum gap between two requests to the same host
const MAX_REQUESTS = 280; // hard cap over the whole run
const ECHORDS_PROBES = 3; // E-Chords is behind Cloudflare; probe a few songs only
const TAB4U_EN_SAMPLE = 8; // Tab4U also hosts English songs; sample the first N English songs
const BLOCK_AFTER = 2; // stop calling a source after N consecutive 403/429

/** Manual review of the auto title/artist check (`songId:sourceId` → is it the requested song?). */
const MANUAL_VERDICTS: Record<string, boolean> = {
  'en-14:ultimate-guitar': true, // listed under "Misc Soundtrack – A Star Is Born - Shallow": same song
  'edge-il-english:tab4u': true, // artist written in Hebrew (נועה קירל) – same song
};

interface Song {
  id: string;
  title: string;
  artist: string;
  lang: 'he' | 'en';
  durationMs?: number;
  group: string;
  edge?: string;
  itunesMatch?: string;
}

type Outcome = 'found' | 'not-found' | 'transient' | 'rate-limited' | 'format-changed' | 'error' | 'skipped';

interface Attempt {
  outcome: Outcome;
  latencyMs?: number;
  requests?: number;
  httpStatuses?: number[];
  error?: string;
}

interface LyricsRecord extends Attempt {
  synced?: boolean;
  plainOnly?: boolean;
  instrumental?: boolean;
  lineCount?: number;
  durationMs?: number;
  /** Diagnostic for adapter misses: LRCLIB /search by track name only, no artist/duration filter. */
  relaxed?: RelaxedLookup;
  /** Diagnostic: adapter re-run with the iTunes (store) artist/title – the metadata a recognizer like Shazam returns. */
  storeMeta?: { artist: string; title: string; outcome: Outcome; synced?: boolean; plainOnly?: boolean };
}

interface RelaxedLookup {
  hits: number;
  /** Hits whose track name is similar (≥0.8) to the query title. */
  titleMatches: number;
  /** Title matches whose artist is also similar (≥0.5). */
  titleArtistMatches: number;
  titleArtistSynced: number;
  /** Smallest |duration - query duration| among title+artist matches, in seconds. */
  minDurationDiffS?: number;
}

interface ChordsRecord extends Attempt {
  url?: string;
  matchedTitle?: string;
  matchedArtist?: string;
  lyricLineCount?: number;
  chordCount?: number;
  /** matched LRC lines / non-empty LRC lines, when lyrics were found. */
  alignRatio?: number;
  alignAgainst?: 'synced' | 'plain';
  /** Auto-check that the returned page is the requested song (title + artist similarity). */
  matchOk?: boolean;
}

interface SongResult {
  id: string;
  title: string;
  artist: string;
  lang: 'he' | 'en';
  group: string;
  edge?: string;
  lyrics: LyricsRecord;
  chords: Record<string, ChordsRecord>;
}

interface RunFile {
  runAt: string;
  node: string;
  totalRequests: number;
  delayMs: number;
  runs?: { runAt: string; requests: number; note?: string }[];
  songs: SongResult[];
}

const CHORD_SOURCES = ['tab4u', 'nagnu', 'ultimate-guitar', 'echords'] as const;
type ChordSourceId = (typeof CHORD_SOURCES)[number];

// ---------- polite, instrumented fetch ----------

let totalRequests = 0;
const lastRequestAt = new Map<string, number>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

class BudgetExceeded extends Error {}

interface Meter {
  requests: number;
  waitedMs: number;
  statuses: number[];
}

function meteredFetch(meter: Meter): FetchFn {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (totalRequests >= MAX_REQUESTS) throw new BudgetExceeded('request budget exhausted');
    const host = new URL(String(input)).host;
    const wait = (lastRequestAt.get(host) ?? 0) + DELAY_MS - Date.now();
    if (wait > 0) {
      meter.waitedMs += wait;
      await sleep(wait);
    }
    lastRequestAt.set(host, Date.now());
    totalRequests++;
    meter.requests++;
    const res = await fetch(input, init);
    meter.statuses.push(res.status);
    return res;
  }) as FetchFn;
}

async function attempt<T>(make: (fetchFn: FetchFn) => Source<T>, query: SongQuery): Promise<{ value: T | null; record: Attempt }> {
  const meter: Meter = { requests: 0, waitedMs: 0, statuses: [] };
  const source = make(meteredFetch(meter));
  const started = Date.now();
  let value: T | null = null;
  let outcome: Outcome;
  let error: string | undefined;
  try {
    value = await source.fetch(query);
    outcome = value === null ? 'not-found' : 'found';
  } catch (e) {
    if (e instanceof SourceError) {
      outcome = e.kind;
      error = e.message;
    } else if (e instanceof BudgetExceeded) {
      outcome = 'skipped';
      error = e.message;
    } else {
      outcome = 'error';
      error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    }
  }
  const latencyMs = Date.now() - started - meter.waitedMs;
  return {
    value,
    record: { outcome, latencyMs, requests: meter.requests, httpStatuses: meter.statuses, ...(error ? { error } : {}) },
  };
}

// ---------- experiment ----------

function chordFactories(): Record<ChordSourceId, (f: FetchFn) => Source<ChordsResult>> {
  return {
    tab4u: (fetchFn) => createTab4uSource({ fetchFn, timeoutMs: 15000 }),
    nagnu: (fetchFn) => createNagnuSource({ fetchFn, timeoutMs: 15000 }),
    'ultimate-guitar': (fetchFn) => createUltimateGuitarSource({ fetchFn, timeoutMs: 15000 }),
    echords: (fetchFn) => createEchordsSource({ fetchFn, timeoutMs: 15000 }),
  };
}

/** Which chord sources are queried for a song (keeps the run within the request budget). */
function plannedSources(song: Song, enIndex: number): ChordSourceId[] {
  if (song.lang === 'he') return ['tab4u', 'nagnu'];
  const list: ChordSourceId[] = ['ultimate-guitar'];
  if (enIndex < TAB4U_EN_SAMPLE || song.id === 'edge-il-english') list.push('tab4u');
  if (enIndex < ECHORDS_PROBES) list.push('echords');
  return list;
}

function looselySame(a: string, b: string, min: number): boolean {
  const na = normalizeText(a).replace(/[^\p{L}\p{N}]/gu, '');
  const nb = normalizeText(b).replace(/[^\p{L}\p{N}]/gu, '');
  if (!na || !nb) return false;
  return na.includes(nb) || nb.includes(na) || similarity(a, b) >= min;
}

function matchOk(song: { title: string; artist: string }, title?: string, artist?: string): boolean | undefined {
  if (!title) return undefined;
  return looselySame(title, song.title, 0.7) && (!artist || looselySame(artist, song.artist, 0.5));
}

async function relaxedLrclib(song: Song): Promise<RelaxedLookup | undefined> {
  const meter: Meter = { requests: 0, waitedMs: 0, statuses: [] };
  try {
    const res = await meteredFetch(meter)(`https://lrclib.net/api/search?${new URLSearchParams({ track_name: song.title })}`, {
      headers: { 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) return undefined;
    const hits = (await res.json()) as { trackName: string; artistName: string; duration: number; syncedLyrics: string | null }[];
    const titleMatches = hits.filter((h) => looselySame(h.trackName, song.title, 0.8));
    const both = titleMatches.filter((h) => looselySame(h.artistName, song.artist, 0.5));
    const diffs = song.durationMs ? both.map((h) => Math.abs(h.duration - song.durationMs! / 1000)) : [];
    return {
      hits: hits.length,
      titleMatches: titleMatches.length,
      titleArtistMatches: both.length,
      titleArtistSynced: both.filter((h) => h.syncedLyrics).length,
      ...(diffs.length ? { minDurationDiffS: Math.round(Math.min(...diffs)) } : {}),
    };
  } catch {
    return undefined;
  }
}

function alignment(lines: LyricLine[], chordPro: string): number | undefined {
  const textLines = lines.filter((l) => l.text.trim());
  if (!textLines.length) return undefined;
  const aligned = alignChordsToLyrics(textLines, parseChordPro(chordPro));
  return aligned.filter((l) => l.matched).length / textLines.length;
}

function chordStats(chordPro: string): { lyricLineCount: number; chordCount: number } {
  const song = parseChordPro(chordPro);
  let lyricLineCount = 0;
  let chordCount = 0;
  for (const line of song.lines) {
    if (line.type !== 'lyrics') continue;
    if (line.segments.some((s) => s.text.trim())) lyricLineCount++;
    chordCount += line.segments.filter((s) => s.chord).length;
  }
  return { lyricLineCount, chordCount };
}

function loadSongs(): Song[] {
  return JSON.parse(readFileSync(resolve(ROOT, 'tests/fixtures/songs.json'), 'utf8')) as Song[];
}

async function run(only?: Set<string>): Promise<RunFile> {
  const songs = loadSongs().filter((s) => !only || only.has(s.id));
  const factories = chordFactories();
  const consecutiveBlocks = new Map<string, number>();
  const results: SongResult[] = [];
  let enIndex = 0;

  for (const song of songs) {
    const query: SongQuery = { title: song.title, artist: song.artist, lang: song.lang, ...(song.durationMs ? { durationMs: song.durationMs } : {}) };
    const lyricsAttempt = await attempt<LyricsResult>((fetchFn) => createLrclibSource({ fetchFn, timeoutMs: 15000 }), query);
    const ly = lyricsAttempt.value;
    const lyrics: LyricsRecord = {
      ...lyricsAttempt.record,
      ...(ly
        ? {
            synced: ly.synced,
            plainOnly: !ly.synced && !ly.instrumental,
            instrumental: ly.instrumental,
            lineCount: ly.lines.length,
            ...(ly.durationMs ? { durationMs: ly.durationMs } : {}),
          }
        : {}),
    };
    if (lyrics.outcome === 'not-found') {
      const relaxed = await relaxedLrclib(song);
      if (relaxed) lyrics.relaxed = relaxed;
    }

    const chords: Record<string, ChordsRecord> = {};
    for (const sourceId of plannedSources(song, song.lang === 'en' ? enIndex : -1)) {
      if ((consecutiveBlocks.get(sourceId) ?? 0) >= BLOCK_AFTER) {
        chords[sourceId] = { outcome: 'skipped', error: `disabled after ${BLOCK_AFTER} consecutive blocks` };
        continue;
      }
      const { value, record } = await attempt(factories[sourceId], query);
      consecutiveBlocks.set(sourceId, record.outcome === 'rate-limited' ? (consecutiveBlocks.get(sourceId) ?? 0) + 1 : 0);
      const rec: ChordsRecord = { ...record };
      if (value) {
        rec.url = value.url;
        if (value.title) rec.matchedTitle = value.title;
        if (value.artist) rec.matchedArtist = value.artist;
        const ok = matchOk(song, value.title, value.artist);
        if (ok !== undefined) rec.matchOk = ok;
        Object.assign(rec, chordStats(value.chordPro));
        if (ly && ly.lines.length) {
          const ratio = alignment(ly.lines, value.chordPro);
          if (ratio !== undefined) {
            rec.alignRatio = Math.round(ratio * 1000) / 1000;
            rec.alignAgainst = ly.synced ? 'synced' : 'plain';
          }
        }
      }
      chords[sourceId] = rec;
    }
    if (song.lang === 'en') enIndex++;

    const summary = Object.entries(chords).map(([k, v]) => `${k}=${v.outcome}${v.alignRatio !== undefined ? `(${v.alignRatio})` : ''}`);
    console.log(`${song.id.padEnd(18)} lrclib=${lyrics.outcome}${lyrics.synced ? '(synced)' : lyrics.plainOnly ? '(plain)' : ''} ${summary.join(' ')}  [req ${totalRequests}]`);
    results.push({
      id: song.id,
      title: song.title,
      artist: song.artist,
      lang: song.lang,
      group: song.group,
      ...(song.edge ? { edge: song.edge } : {}),
      lyrics,
      chords,
    });
  }
  return { runAt: new Date().toISOString(), node: process.version, totalRequests, delayMs: DELAY_MS, songs: results };
}

// ---------- report ----------

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}% (${n}/${d})` : '—');
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const ms = (xs: number[]) => (xs.length ? `${Math.round(median(xs))} / ${Math.round(avg(xs))} ms` : '—');
const ratio = (xs: number[]) => (xs.length ? `${Math.round(100 * avg(xs))}% (n=${xs.length})` : '—');

const isOk = (s: SongResult, c: ChordsRecord) =>
  MANUAL_VERDICTS[`${s.id}:${sourceIdOf(s, c)}`] ?? c.matchOk ?? matchOk(s, c.matchedTitle, c.matchedArtist) ?? true;
const sourceIdOf = (s: SongResult, c: ChordsRecord) => Object.entries(s.chords).find(([, v]) => v === c)?.[0] ?? '';
const correct = (s: SongResult, c?: ChordsRecord) => !!c && c.outcome === 'found' && isOk(s, c);

function table(title: string, songs: SongResult[]): string {
  const out: string[] = [`### ${title} (${songs.length} songs)`, ''];
  const ly = songs.map((s) => s.lyrics).filter((l) => l.outcome !== 'skipped');
  const lyFound = ly.filter((l) => l.outcome === 'found');
  out.push('| Metric | LRCLIB |', '|---|---|');
  out.push(`| Synced lyrics | ${pct(ly.filter((l) => l.synced).length, ly.length)} |`);
  out.push(`| Plain lyrics only | ${pct(ly.filter((l) => l.plainOnly).length, ly.length)} |`);
  out.push(`| Instrumental flag | ${pct(ly.filter((l) => l.instrumental).length, ly.length)} |`);
  out.push(`| Any lyrics | ${pct(lyFound.filter((l) => !l.instrumental).length, ly.length)} |`);
  out.push(`| Not found | ${pct(ly.filter((l) => l.outcome === 'not-found').length, ly.length)} |`);
  out.push(`| Errors | ${pct(ly.filter((l) => !['found', 'not-found'].includes(l.outcome)).length, ly.length)} |`);
  const store = ly.filter((l) => l.storeMeta);
  if (store.length) {
    out.push(`| Synced, query = store metadata (Latin artist, as Shazam/iTunes return) | ${pct(store.filter((l) => l.storeMeta!.synced).length, store.length)} |`);
    out.push(`| Any lyrics, query = store metadata | ${pct(store.filter((l) => l.storeMeta!.outcome === 'found').length, store.length)} |`);
    out.push(`| Synced, Hebrew **or** store metadata query | ${pct(store.filter((l) => l.synced || l.storeMeta!.synced).length, store.length)} |`);
    out.push(`| Any lyrics, Hebrew **or** store metadata query | ${pct(store.filter((l) => l.outcome === 'found' || l.storeMeta!.outcome === 'found').length, store.length)} |`);
  }
  out.push(`| Latency median / avg (excl. politeness delay) | ${ms(ly.map((l) => l.latencyMs ?? 0))} |`, '');

  const used = CHORD_SOURCES.filter((id) => songs.some((s) => s.chords[id]));
  out.push(`| Metric | ${used.join(' | ')} |`, `|---|${used.map(() => '---').join('|')}|`);
  const per = (fn: (recs: [SongResult, ChordsRecord][]) => string) =>
    used
      .map((id) =>
        fn(songs.map((s) => [s, s.chords[id]] as const).filter((p): p is [SongResult, ChordsRecord] => !!p[1] && p[1].outcome !== 'skipped')),
      )
      .join(' | ');
  out.push(`| Attempted | ${per((r) => String(r.length))} |`);
  out.push(`| Chords returned | ${per((r) => pct(r.filter(([, x]) => x.outcome === 'found').length, r.length))} |`);
  out.push(`| **Correct song** (title+artist auto-check) | ${per((r) => pct(r.filter(([s, x]) => correct(s, x)).length, r.length))} |`);
  out.push(`| Wrong song returned | ${per((r) => pct(r.filter(([s, x]) => x.outcome === 'found' && !isOk(s, x)).length, r.length))} |`);
  out.push(`| Not found | ${per((r) => pct(r.filter(([, x]) => x.outcome === 'not-found').length, r.length))} |`);
  out.push(`| Blocked (403/429) | ${per((r) => pct(r.filter(([, x]) => x.outcome === 'rate-limited').length, r.length))} |`);
  out.push(`| Other errors | ${per((r) => pct(r.filter(([, x]) => ['transient', 'format-changed', 'error'].includes(x.outcome)).length, r.length))} |`);
  out.push(`| Latency median / avg (excl. delay) | ${per((r) => ms(r.map(([, x]) => x.latencyMs ?? 0)))} |`);
  out.push(`| Avg requests / song | ${per((r) => (r.length ? avg(r.map(([, x]) => x.requests ?? 0)).toFixed(1) : '—'))} |`);
  const aligned = (kind: 'synced' | 'plain') => (r: [SongResult, ChordsRecord][]) =>
    ratio(r.filter(([s, x]) => correct(s, x) && x.alignAgainst === kind).map(([, x]) => x.alignRatio!));
  out.push(`| Align ratio vs synced LRC (correct songs) | ${per(aligned('synced'))} |`);
  out.push(`| Align ratio vs plain lyrics (correct songs) | ${per(aligned('plain'))} |`, '');

  const anyCorrect = songs.filter((s) => Object.values(s.chords).some((c) => correct(s, c))).length;
  const both = songs.filter((s) => s.lyrics.synced && Object.values(s.chords).some((c) => correct(s, c))).length;
  const lyricsOrChords = songs.filter((s) => (s.lyrics.outcome === 'found' && !s.lyrics.instrumental) || Object.values(s.chords).some((c) => correct(s, c))).length;
  out.push(`- **Any correct chords (union of sources):** ${pct(anyCorrect, songs.length)}`);
  out.push(`- **Synced lyrics + correct chords:** ${pct(both, songs.length)}`);
  if (songs.some((s) => s.lyrics.storeMeta)) {
    const both2 = songs.filter((s) => (s.lyrics.synced || s.lyrics.storeMeta?.synced) && Object.values(s.chords).some((c) => correct(s, c))).length;
    out.push(`- **Synced lyrics (Hebrew or store-metadata query) + correct chords:** ${pct(both2, songs.length)}`);
  }
  out.push(`- **Something to show (lyrics or chords):** ${pct(lyricsOrChords, songs.length)}`, '');
  return out.join('\n');
}

function failures(songs: SongResult[]): string {
  const rows: string[] = ['| Song | Group | LRCLIB | Correct chords | Note |', '|---|---|---|---|---|'];
  for (const s of songs) {
    const good = Object.entries(s.chords).filter(([, c]) => correct(s, c));
    const wrong = Object.entries(s.chords).filter(([, c]) => c.outcome === 'found' && !isOk(s, c));
    const errs = [s.lyrics, ...Object.values(s.chords)].filter((a) => !['found', 'not-found', 'skipped'].includes(a.outcome));
    const lowAlign = good.filter(([, c]) => c.alignRatio !== undefined && c.alignRatio < 0.6);
    const notes: string[] = [];
    if (!good.length) notes.push('no correct chords from any source');
    if (s.lyrics.outcome !== 'found') {
      const r = s.lyrics.relaxed;
      notes.push(
        r
          ? `no lyrics via adapter; LRCLIB search by title only: ${r.hits} hits, ${r.titleMatches} title matches, ${r.titleArtistMatches} title+artist (${r.titleArtistSynced} synced${r.minDurationDiffS !== undefined ? `, closest duration Δ${r.minDurationDiffS}s` : ''})`
          : 'no lyrics',
      );
    }
    if (errs.length) notes.push(`errors: ${errs.map((e) => e.error ?? e.outcome).join('; ')}`);
    if (wrong.length) notes.push(`wrong song: ${wrong.map(([k, c]) => `${k} → "${c.matchedTitle}" / ${c.matchedArtist ?? '?'}${c.alignRatio !== undefined ? ` (align ${c.alignRatio})` : ''}`).join('; ')}`);
    if (lowAlign.length) notes.push(`low alignment: ${lowAlign.map(([k, c]) => `${k} ${c.alignRatio}`).join(', ')}`);
    if (!notes.length) continue;
    const ly = s.lyrics.synced ? 'synced' : s.lyrics.plainOnly ? 'plain' : s.lyrics.instrumental ? 'instrumental' : s.lyrics.outcome;
    rows.push(`| ${s.id} ${s.artist} – ${s.title} | ${s.edge ?? s.group} | ${ly} | ${good.map(([k]) => k).join(', ') || '—'} | ${notes.join('. ')} |`);
  }
  return rows.join('\n');
}

function perSong(songs: SongResult[]): string {
  const rows = ['| Song | LRCLIB | tab4u | nagnu | UG | echords |', '|---|---|---|---|---|---|'];
  const cell = (s: SongResult, c?: ChordsRecord) => {
    if (!c) return '';
    if (c.outcome === 'found') {
      const align = c.alignRatio !== undefined ? ` ${Math.round(c.alignRatio * 100)}%` : '';
      return isOk(s, c) ? `✅${align}` : `⚠️ wrong song${align}`;
    }
    return c.outcome === 'not-found' ? '❌' : c.outcome;
  };
  for (const s of songs) {
    const ly0 = s.lyrics.synced ? '✅ synced' : s.lyrics.plainOnly ? '📝 plain' : s.lyrics.instrumental ? '🎸 instr.' : s.lyrics.outcome === 'not-found' ? '❌' : s.lyrics.outcome;
    const sm = s.lyrics.storeMeta;
    const ly = sm ? `${ly0} · store meta: ${sm.synced ? '✅ synced' : sm.plainOnly ? '📝 plain' : sm.outcome === 'not-found' ? '❌' : sm.outcome}` : ly0;
    rows.push(
      `| ${s.id} ${s.artist} – ${s.title} | ${ly} | ${cell(s, s.chords.tab4u)} | ${cell(s, s.chords.nagnu)} | ${cell(s, s.chords['ultimate-guitar'])} | ${cell(s, s.chords.echords)} |`,
    );
  }
  return rows.join('\n');
}

function report(data: RunFile): string {
  const he = data.songs.filter((s) => s.lang === 'he' && s.group !== 'edge');
  const en = data.songs.filter((s) => s.lang === 'en' && s.group !== 'edge');
  const edge = data.songs.filter((s) => s.group === 'edge');
  const runs = data.runs?.length ? data.runs.map((r) => `${r.runAt} (${r.requests} req${r.note ? `, ${r.note}` : ''})`).join('; ') : data.runAt;
  return [
    '# Source coverage – EXP-05 (LRCLIB) + EXP-07..EXP-10 (chords)',
    '',
    `Generated by \`experiments/coverage/run.ts\`. Runs: ${runs}. Node ${data.node}; ${data.totalRequests} HTTP requests in total, ≥${data.delayMs} ms between requests to the same host.`,
    'Raw data: [`results.json`](./results.json) (booleans / counts / URLs / matched title+artist only – no lyrics or chord text).',
    '',
    'Method: each song from `tests/fixtures/songs.json` is passed (title, artist, iTunes duration) to the real adapters in',
    '`functions/src/adapters` (no retries, no router). Hebrew songs → Tab4U + Nagnu; English songs → Ultimate Guitar, plus Tab4U on the first',
    `${TAB4U_EN_SAMPLE} English songs (+ the Israeli/English edge case) and E-Chords on the first ${ECHORDS_PROBES} (Cloudflare probe; auto-disabled after ${BLOCK_AFTER} consecutive 403s).`,
    '"Correct song" = returned page title ≈ query title and artist ≈ query artist (containment or bigram similarity), with manual overrides in `MANUAL_VERDICTS`.',
    '"Align ratio" = LRC lines matched by `alignChordsToLyrics` / non-empty LRC lines (correct songs only).',
    'Latency = adapter wall time minus politeness delay (search + song page, i.e. ~2 requests).',
    'Interpretation and decisions: [`../DECISIONS.md`](../DECISIONS.md).',
    '',
    '## Hebrew',
    '',
    table('Hebrew (15 popular + 5 older)', he),
    '## English',
    '',
    table('English (15 popular + 5 less known)', en),
    '## Edge cases',
    '',
    table('Edge cases (live, cover, IL artist/English title, instrumental, very new)', edge),
    '## Notable failures',
    '',
    failures(data.songs),
    '',
    '## Per song',
    '',
    perSong(data.songs),
    '',
  ].join('\n');
}

// ---------- main ----------

const args = process.argv.slice(2);
const onlyArg = args.find((a) => a.startsWith('--only='));
const previous = existsSync(RESULTS_JSON) ? (JSON.parse(readFileSync(RESULTS_JSON, 'utf8')) as RunFile) : undefined;
let data: RunFile;

if (args.includes('--report-only')) {
  if (!previous) throw new Error('results.json not found – run without --report-only first');
  data = previous;
} else if (args.includes('--backfill-relaxed')) {
  if (!previous) throw new Error('results.json not found');
  const songs = new Map(loadSongs().map((s) => [s.id, s]));
  for (const r of previous.songs) {
    const song = songs.get(r.id);
    if (!song || r.lyrics.outcome !== 'not-found' || r.lyrics.relaxed) continue;
    const relaxed = await relaxedLrclib(song);
    if (relaxed) r.lyrics.relaxed = relaxed;
    console.log(r.id, JSON.stringify(relaxed));
  }
  data = mergeRuns(previous, { ...previous, totalRequests }, 'LRCLIB relaxed-search backfill');
} else if (args.includes('--backfill-store-meta')) {
  if (!previous) throw new Error('results.json not found');
  const songs = new Map(loadSongs().map((s) => [s.id, s]));
  for (const r of previous.songs) {
    const song = songs.get(r.id);
    const match = song?.itunesMatch;
    if (!song || song.lang !== 'he' || !match || r.lyrics.storeMeta) continue;
    const cut = match.lastIndexOf(' - ');
    const artist = match.slice(0, cut).split(/ & |, /)[0]!.trim();
    const title = match.slice(cut + 3).trim();
    const query: SongQuery = { artist, title, lang: 'he', ...(song.durationMs ? { durationMs: song.durationMs } : {}) };
    const { value, record } = await attempt<LyricsResult>((fetchFn) => createLrclibSource({ fetchFn, timeoutMs: 15000 }), query);
    r.lyrics.storeMeta = {
      artist,
      title,
      outcome: record.outcome,
      ...(value ? { synced: value.synced, plainOnly: !value.synced && !value.instrumental } : {}),
    };
    console.log(r.id, JSON.stringify(r.lyrics.storeMeta));
  }
  data = mergeRuns(previous, { ...previous, totalRequests }, 'LRCLIB store-metadata backfill');
} else {
  const only = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',')) : undefined;
  const fresh = await run(only);
  data = only && previous ? mergeRuns(previous, fresh, `re-run ${[...only].join(',')}`) : fresh;
  console.log(`\n${fresh.totalRequests} requests.`);
}
if (!args.includes('--report-only')) writeFileSync(RESULTS_JSON, `${JSON.stringify(data, null, 2)}\n`);
writeFileSync(RESULTS_MD, report(data));
console.log(`Wrote ${RESULTS_MD}`);

/** Replaces re-run songs in `base` (keeping song order) and appends the run to the run log. */
function mergeRuns(base: RunFile, fresh: RunFile, note: string): RunFile {
  const byId = new Map(fresh.songs.map((s) => [s.id, s]));
  const runs = base.runs?.length ? base.runs : [{ runAt: base.runAt, requests: base.totalRequests }];
  return {
    ...base,
    runAt: fresh.runAt,
    totalRequests: base.totalRequests + fresh.totalRequests,
    runs: [...runs, { runAt: new Date().toISOString(), requests: fresh.totalRequests, note }],
    songs: base.songs.map((s) => byId.get(s.id) ?? s),
  };
}
