#!/usr/bin/env node
// Status of every site songs come from: songs served from it (song cache) and whether it is marked as blocking us.
//
//   npm run sites:status
//   npm run sites:status -- --quick   # marks only: skips reading the song cache (a few reads, for frequent reports)
//
// Marks live in Firestore `blockedSites/{id}`. A temporary mark (`probeAt`) is re-checked by the scheduled job 10 minutes,
// 12, 24 and 48 hours after it was set; it becomes permanent only when all four fail. Delete a document to let the
// server try that site again.
// Auth: see tools/firestore.mjs.
import { accessToken, defaultProject, readCollection } from './firestore.mjs';

const SITES = [
  ['lrclib', 'LRCLIB', 'lyrics'],
  ['ultimate-guitar', 'Ultimate Guitar', 'chords'],
  ['tab4u', 'Tab4U', 'chords'],
  ['tabs4acoustic', 'Tabs4Acoustic', 'chords'],
  ['tavimlekulam', 'Tavim Lekulam', 'chords'],
  ['unichord', 'Unichord', 'chords'],
  ['nagnu', 'Nagnu', 'chords'],
  ['e-chords', 'E-Chords', 'chords'],
];

const project = defaultProject();
const token = await accessToken();
const quick = process.argv.includes('--quick');
const [cached, blocked] = await Promise.all([quick ? [] : readCollection(project, token, 'songs'), readCollection(project, token, 'blockedSites')]);
const songs = cached.map((d) => {
  try {
    return { ...JSON.parse(d.json), updatedAt: d.updatedAt };
  } catch {
    return null;
  }
}).filter(Boolean);
const marks = Object.fromEntries(blocked.map((d) => [d.id, d]));
const date = (t) => (t ? new Date(t).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '-');

const rows = SITES.map(([id, name, kind]) => {
  const served = songs.filter((s) => s.sources?.[kind] === id);
  const last = Math.max(0, ...served.map((s) => s.updatedAt ?? 0));
  const mark = marks[id];
  return {
    site: name,
    kind,
    ...(quick ? {} : { songs: served.length, lastSong: date(last) }),
    status: !mark
      ? 'active'
      : typeof mark.probeAt === 'number'
        ? `PAUSED (temporary) since ${date(mark.at)}, re-check ${(mark.probes ?? 0) + 1}/4 at ${date(mark.probeAt)}`
        : `BLOCKED since ${date(mark.at)}`,
    ...(mark ? { reason: mark.reason } : {}),
  };
});
if (!quick) console.log(`Song cache: ${songs.length} songs`);
console.table(rows);
