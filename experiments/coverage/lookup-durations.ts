/**
 * Fills `durationMs` (and `itunesMatch`) in tests/fixtures/songs.json from the iTunes Search API (free, no key).
 * Run from the repo root: `npx tsx experiments/coverage/lookup-durations.ts [--force]`
 * Only songs without durationMs are looked up unless --force is given. ~3 s between requests.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface Song {
  id: string;
  title: string;
  artist: string;
  lang: 'he' | 'en';
  group: string;
  durationMs?: number;
  itunesMatch?: string;
  itunesTerm?: string;
  [key: string]: unknown;
}

const FILE = resolve('tests/fixtures/songs.json');
const force = process.argv.includes('--force');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const songs = JSON.parse(readFileSync(FILE, 'utf8')) as Song[];
for (const song of songs) {
  if (song.durationMs && !force) continue;
  const params = new URLSearchParams({
    term: song.itunesTerm ?? `${song.artist} ${song.title}`,
    entity: 'song',
    limit: '1',
    country: song.lang === 'he' ? 'IL' : 'US',
  });
  try {
    const res = await fetch(`https://itunes.apple.com/search?${params}`);
    const body = (await res.json()) as { results?: { trackName: string; artistName: string; trackTimeMillis?: number }[] };
    const hit = body.results?.[0];
    if (hit?.trackTimeMillis) {
      song.durationMs = hit.trackTimeMillis;
      song.itunesMatch = `${hit.artistName} - ${hit.trackName}`;
    }
    console.log(song.id, hit ? `${song.itunesMatch} ${song.durationMs}` : 'NO MATCH');
  } catch (e) {
    console.log(song.id, 'ERROR', (e as Error).message);
  }
  await sleep(3000);
}

const ordered = songs.map(({ id, title, artist, lang, durationMs, group, ...rest }) => ({ id, title, artist, lang, durationMs, group, ...rest }));
writeFileSync(FILE, `[\n${ordered.map((s) => `  ${JSON.stringify(s)}`).join(',\n')}\n]\n`);
