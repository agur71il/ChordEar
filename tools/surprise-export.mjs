#!/usr/bin/env node
// Saves the "Surprise me" pool (Firestore `surprise` collection) to data/surprise-pool.json, as a backup in git.
//
//   npm run surprise:export                    # write the file now
//   npm run surprise:export -- --when-checked  # only once no seed song is waiting for its check
//
// The file is sorted and leaves out fields that change on every check (random order, attempts, check times of
// waiting songs), so it only changes when songs are added, approved, rejected or rated. Auth: see tools/firestore.mjs.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { accessToken, defaultProject, readCollection, ROOT } from './firestore.mjs';

export const OUT_FILE = join(ROOT, 'data', 'surprise-pool.json');

/**
 * Stable, diff-friendly entries: only what describes the song and its standing. `checkedAt` (when the song was
 * approved / rejected, or added by a user's play) only once decided: it doesn't change after that.
 */
export function toExport(docs) {
  return docs
    .map(({ title, artist, lang, origin, status, reason, ratings, checkedAt }) => ({
      title,
      artist,
      lang,
      origin,
      status,
      ...(reason ? { reason } : {}),
      ...(ratings && Object.keys(ratings).length ? { ratings } : {}),
      ...(status !== 'pending' && typeof checkedAt === 'number' ? { checkedAt } : {}),
    }))
    .sort((a, b) => `${a.lang}|${a.artist}|${a.title}`.localeCompare(`${b.lang}|${b.artist}|${b.title}`));
}

export function summary(songs) {
  const count = (status) => songs.filter((s) => s.status === status).length;
  return { total: songs.length, ok: count('ok'), pending: count('pending'), rejected: count('rejected') };
}

async function main() {
  const whenChecked = process.argv.includes('--when-checked');
  const docs = await readCollection(defaultProject(), await accessToken(), 'surprise');
  const songs = toExport(docs);
  const stats = summary(songs);
  console.log(`surprise pool: ${JSON.stringify(stats)}`);
  if (whenChecked && stats.pending > 0) {
    console.log(`${stats.pending} song(s) still waiting for their check: not exported yet.`);
    return;
  }
  const json = `${JSON.stringify({ ...stats, songs }, null, 1)}\n`;
  let previous = '';
  try {
    previous = readFileSync(OUT_FILE, 'utf8');
  } catch {
    // First export.
  }
  if (previous === json) {
    console.log('No change.');
    return;
  }
  mkdirSync(dirname(OUT_FILE), { recursive: true });
  writeFileSync(OUT_FILE, json);
  console.log(`Wrote ${OUT_FILE}`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
