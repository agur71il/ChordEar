#!/usr/bin/env node
// Summarizes user ratings from the Firestore `feedback` collection (written by POST /api/feedback).
//
//   npm run feedback:report                       # all feedback, project from .firebaserc
//   npm run feedback:report -- --days 7           # last 7 days only
//   npm run feedback:report -- --out my.csv --json raw.json
//   npm run feedback:report -- --input raw.json   # analyze a saved export (no network)
//
// Auth: reuses the Firebase CLI login (`npx firebase-tools login`): the refresh token stored in
// ~/.config/configstore/firebase-tools.json is exchanged for an access token by firebase-tools' own
// lib/auth.js (resolved from node_modules, the global npm root or the npx cache). Alternatively set
// FIRESTORE_ACCESS_TOKEN (e.g. `gcloud auth print-access-token`).
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CATEGORIES = ['detection', 'lyrics', 'sync', 'key', 'chords'];

function parseArgs(argv) {
  const args = { out: 'feedback.csv', days: undefined, json: undefined, input: undefined, project: undefined, worst: 15 };
  for (let i = 0; i < argv.length; i++) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (flag === '--project') (args.project = value), i++;
    else if (flag === '--out') (args.out = value), i++;
    else if (flag === '--days') (args.days = Number(value)), i++;
    else if (flag === '--json') (args.json = value), i++;
    else if (flag === '--input') (args.input = value), i++;
    else if (flag === '--worst') (args.worst = Number(value)), i++;
    else if (flag === '--help' || flag === '-h') {
      console.log('Usage: node tools/feedback-report.mjs [--project id] [--days N] [--out feedback.csv] [--json raw.json] [--input raw.json] [--worst 15]');
      process.exit(0);
    }
  }
  return args;
}

function defaultProject() {
  try {
    return JSON.parse(readFileSync(join(ROOT, '.firebaserc'), 'utf8')).projects.default;
  } catch {
    return 'chordear';
  }
}

// ---------- auth ----------

function findFirebaseToolsLib() {
  const require = createRequire(join(ROOT, 'package.json'));
  try {
    return dirname(require.resolve('firebase-tools/lib/auth.js'));
  } catch {
    // Not a local dependency.
  }
  const candidates = [];
  try {
    candidates.push(join(execSync('npm root -g', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(), 'firebase-tools'));
  } catch {
    // npm not on PATH.
  }
  const npxDirs = [join(process.env.LOCALAPPDATA ?? '', 'npm-cache', '_npx'), join(homedir(), '.npm', '_npx')];
  const scanNpx = () => {
    for (const dir of npxDirs) {
      if (!existsSync(dir)) continue;
      for (const entry of readdirSync(dir)) candidates.push(join(dir, entry, 'node_modules', 'firebase-tools'));
    }
  };
  scanNpx();
  let found = candidates.find((c) => existsSync(join(c, 'lib', 'auth.js')));
  if (!found) {
    console.error('firebase-tools not found locally; fetching it into the npx cache (one-time)…');
    execSync('npx --yes firebase-tools@14 --version', { stdio: 'ignore', shell: true });
    scanNpx();
    found = candidates.find((c) => existsSync(join(c, 'lib', 'auth.js')));
  }
  if (!found) throw new Error('Could not locate firebase-tools. Install it (npm i -g firebase-tools) or set FIRESTORE_ACCESS_TOKEN.');
  return join(found, 'lib');
}

async function accessToken() {
  if (process.env.FIRESTORE_ACCESS_TOKEN) return process.env.FIRESTORE_ACCESS_TOKEN;
  const configPath = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'configstore', 'firebase-tools.json');
  if (!existsSync(configPath)) throw new Error(`Not logged in to the Firebase CLI (${configPath} missing). Run: npx firebase-tools login`);
  const tokensInStore = JSON.parse(readFileSync(configPath, 'utf8')).tokens ?? {};
  const refreshToken = tokensInStore.refresh_token;
  if (!refreshToken) throw new Error('No refresh token in the Firebase CLI config. Run: npx firebase-tools login');
  const require = createRequire(import.meta.url);
  const auth = require(join(findFirebaseToolsLib(), 'auth.js'));
  // Same scopes as the CLI login (asking for others fails with "credentials are no longer valid").
  const tokens = await auth.getAccessToken(refreshToken, tokensInStore.scopes ?? []);
  if (!tokens?.access_token) throw new Error('firebase-tools returned no access token. Run: npx firebase-tools login --reauth');
  return tokens.access_token;
}

// ---------- Firestore REST ----------

function decodeValue(v) {
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return v.booleanValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('stringValue' in v) return v.stringValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(decodeValue);
  if ('mapValue' in v) return decodeFields(v.mapValue.fields ?? {});
  return undefined;
}

const decodeFields = (fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decodeValue(v)]));

async function fetchFeedback(project, token) {
  const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/feedback`;
  const docs = [];
  let pageToken = '';
  do {
    const url = `${base}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Firestore ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    for (const doc of data.documents ?? []) docs.push({ id: doc.name.split('/').pop(), ...decodeFields(doc.fields ?? {}) });
    pageToken = data.nextPageToken ?? '';
  } while (pageToken);
  return docs;
}

// ---------- analysis ----------

function platformOf(fb) {
  const ua = fb.context?.app?.userAgent ?? '';
  const platform = fb.context?.app?.platform ?? '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
  if (/Android/i.test(ua)) return 'Android';
  if (/Windows/i.test(ua + platform)) return 'Windows';
  if (/Mac/i.test(ua + platform)) return 'macOS';
  if (/Linux/i.test(ua + platform)) return 'Linux';
  return platform || 'unknown';
}

const avg = (values) => values.reduce((a, b) => a + b, 0) / values.length;

function stats(items) {
  const row = { n: items.length };
  for (const c of CATEGORIES) {
    const values = items.map((f) => f.ratings?.[c]).filter((v) => typeof v === 'number');
    row[c] = values.length ? `${avg(values).toFixed(2)} (${values.length})` : '–';
  }
  return row;
}

function breakdown(title, feedback, keyOf) {
  if (feedback.length === 0) return;
  const groups = new Map();
  for (const f of feedback) {
    const key = String(keyOf(f) ?? '–');
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  const sorted = [...groups.entries()].sort((a, b) => b[1].length - a[1].length);
  console.log(`\n## By ${title}  (avg (count) per category)`);
  console.table(Object.fromEntries(sorted.map(([k, items]) => [k, stats(items)])));
}

function meanRating(f) {
  const values = CATEGORIES.map((c) => f.ratings?.[c]).filter((v) => typeof v === 'number');
  return values.length ? avg(values) : undefined;
}

function worstSongs(feedback, limit) {
  const songs = new Map();
  for (const f of feedback) {
    const key = `${f.song?.artist ?? ''} – ${f.song?.title ?? ''}`;
    songs.set(key, [...(songs.get(key) ?? []), f]);
  }
  const rows = [...songs.entries()]
    .map(([song, items]) => {
      const means = items.map(meanRating).filter((v) => v !== undefined);
      const worst = CATEGORIES.map((c) => [c, items.map((f) => f.ratings?.[c]).filter((v) => typeof v === 'number')])
        .filter(([, v]) => v.length)
        .map(([c, v]) => [c, avg(v)])
        .sort((a, b) => a[1] - b[1])[0];
      const last = items[items.length - 1];
      return {
        song,
        avg: means.length ? avg(means) : undefined,
        n: items.length,
        worst: worst ? `${worst[0]} ${worst[1].toFixed(1)}` : '–',
        sources: `${last.song?.sources?.lyrics ?? '–'}/${last.song?.sources?.chords ?? '–'}`,
        comments: items.map((f) => f.comment).filter(Boolean),
      };
    })
    // Comment-only reports (no ratings) sort last.
    .sort((a, b) => (a.avg ?? 6) - (b.avg ?? 6) || b.n - a.n)
    .slice(0, limit);
  console.log('\n## Worst-rated songs  (avg  ×ratings  song  [lyrics/chords source of the latest rating]  weakest category)');
  for (const r of rows) {
    console.log(`- ${r.avg === undefined ? ' n/a' : r.avg.toFixed(2)}  ×${r.n}  ${r.song}  [${r.sources}]  ${r.worst}`);
    for (const c of r.comments.slice(0, 5)) console.log(`      “${c.replace(/\s+/g, ' ').slice(0, 200)}”`);
  }
}

const CSV_COLUMNS = [
  ['id', (f) => f.id],
  ['createdAt', (f) => f.createdAt],
  ['clientTs', (f) => f.clientTs],
  ['kind', (f) => f.kind ?? 'song'],
  ['category', (f) => f.category],
  ['title', (f) => f.song?.title ?? f.context?.lastSong?.title],
  ['artist', (f) => f.song?.artist ?? f.context?.lastSong?.artist],
  ['lang', (f) => f.song?.lang],
  ['synced', (f) => f.song?.synced],
  ['durationMs', (f) => f.song?.durationMs],
  ['lyricsSource', (f) => f.song?.sources?.lyrics],
  ['chordsSource', (f) => f.song?.sources?.chords],
  ['lineCount', (f) => f.song?.lineCount],
  ['chordLineCount', (f) => f.song?.chordLineCount],
  ...CATEGORIES.map((c) => [c, (f) => f.ratings?.[c]]),
  ['comment', (f) => f.comment],
  ['origin', (f) => f.context?.origin],
  ['provider', (f) => f.context?.recognition?.provider],
  ['snapshot', (f) => f.context?.recognition?.snapshot],
  ['attempt', (f) => f.context?.recognition?.attempt],
  ['timeToMatchMs', (f) => f.context?.recognition?.timeToMatchMs],
  ['recognizeCalls', (f) => f.context?.recognition?.recognizeCalls],
  ['offsetMs', (f) => f.context?.recognition?.offsetMs],
  ['clipRms', (f) => f.context?.recognition?.clip?.rms],
  ['clipPeak', (f) => f.context?.recognition?.clip?.peak],
  ['positionMs', (f) => f.context?.playback?.positionMs],
  ['lineIndex', (f) => f.context?.playback?.lineIndex],
  ['paused', (f) => f.context?.playback?.paused],
  ['longPressResyncs', (f) => f.context?.playback?.longPressResyncs],
  ['longPressDriftMs', (f) => f.context?.playback?.longPressDriftMs?.join(' ')],
  ['micResyncs', (f) => f.context?.playback?.micResyncs],
  ['micResyncDriftMs', (f) => f.context?.playback?.micResyncDriftMs?.join(' ')],
  ['micResyncMisses', (f) => f.context?.playback?.micResyncMisses],
  ['transpose', (f) => f.context?.settings?.transpose],
  ['capo', (f) => f.context?.settings?.capo],
  ['fontSize', (f) => f.context?.settings?.fontSize],
  ['chordSourcesTried', (f) => f.context?.settings?.chordSourcesTried?.join(' ')],
  ['serverCached', (f) => f.server?.cached],
  ['serverLyrics', (f) => f.server?.sources?.lyrics],
  ['serverChords', (f) => f.server?.sources?.chords],
  ['version', (f) => f.context?.app?.version],
  ['gitSha', (f) => f.context?.app?.gitSha],
  ['buildTime', (f) => f.context?.app?.buildTime],
  ['platform', platformOf],
  ['standalone', (f) => f.context?.app?.standalone],
  ['uiLang', (f) => f.context?.app?.uiLang],
  ['screen', (f) => (f.context?.app?.screen ? `${f.context.app.screen.w}x${f.context.app.screen.h}@${f.context.app.screen.dpr}` : '')],
  ['online', (f) => f.context?.app?.online],
  ['userAgent', (f) => f.context?.app?.userAgent],
  ['deviceId', (f) => f.deviceId],
  ['ipHash', (f) => f.ipHash],
];

function csvCell(value) {
  if (value === undefined || value === null) return '';
  const s = String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function writeCsv(path, feedback) {
  const lines = [CSV_COLUMNS.map(([name]) => name).join(',')];
  for (const f of feedback) lines.push(CSV_COLUMNS.map(([, get]) => csvCell(get(f))).join(','));
  // BOM so Excel opens Hebrew text as UTF-8.
  writeFileSync(path, `\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const project = args.project ?? defaultProject();
  let feedback;
  if (args.input) {
    feedback = JSON.parse(readFileSync(args.input, 'utf8').replace(/^\uFEFF/, ''));
  } else {
    console.error(`Reading feedback from Firestore project "${project}"…`);
    feedback = await fetchFeedback(project, await accessToken());
  }
  if (args.json) writeFileSync(args.json, JSON.stringify(feedback, null, 2));
  const time = (f) => Date.parse(f.createdAt ?? f.clientTs ?? '') || 0;
  if (args.days) feedback = feedback.filter((f) => time(f) >= Date.now() - args.days * 24 * 60 * 60_000);
  feedback.sort((a, b) => time(a) - time(b));

  console.log(`# ChordEar feedback – ${feedback.length} report(s)${args.days ? ` in the last ${args.days} day(s)` : ''}`);
  console.log(`Firestore console: https://console.firebase.google.com/project/${project}/firestore/databases/-default-/data/~2Ffeedback`);
  if (feedback.length > 0) {
    console.log(`From ${new Date(time(feedback[0])).toISOString()} to ${new Date(time(feedback.at(-1))).toISOString()}`);
    console.log(`Devices: ${new Set(feedback.map((f) => f.deviceId)).size}, with comments: ${feedback.filter((f) => f.comment).length}`);
  }
  // General comments from the home screen are listed separately; the statistics below are song ratings only.
  const general = feedback.filter((f) => f.kind === 'general');
  feedback = feedback.filter((f) => f.kind !== 'general');
  if (general.length > 0) generalComments(general);
  if (feedback.length > 0) {
    console.log(`\n# Song ratings – ${feedback.length}`);
    console.log('\n## Average per category  (avg (count))');
    console.table({ all: stats(feedback) });
    breakdown('chords source', feedback, (f) => f.song?.sources?.chords);
    breakdown('lyrics source', feedback, (f) => f.song?.sources?.lyrics);
    breakdown('song language', feedback, (f) => f.song?.lang);
    breakdown('synced lyrics', feedback, (f) => f.song?.synced);
    breakdown('how the song was opened', feedback, (f) => f.context?.origin);
    breakdown('recognition provider (mic only)', feedback.filter((f) => f.context?.origin === 'mic'), (f) => f.context?.recognition?.provider);
    breakdown('platform', feedback, platformOf);
    breakdown('app version', feedback, (f) => f.context?.app?.version && `${f.context.app.version}${f.context.app.gitSha ? `@${f.context.app.gitSha}` : ''}`);
    worstSongs(feedback, args.worst);
  }
  writeCsv(args.out, [...general, ...feedback]);
  console.log(`\nCSV: ${resolve(args.out)}`);
}

/** Home-screen comments: count per category, then each comment with the debugging details. */
function generalComments(items) {
  console.log(`\n# General comments – ${items.length}`);
  const byCategory = {};
  for (const f of items) byCategory[f.category ?? 'other'] = (byCategory[f.category ?? 'other'] ?? 0) + 1;
  console.table(byCategory);
  for (const f of items.slice(-30).reverse()) {
    const c = f.context ?? {};
    const when = f.createdAt ?? f.clientTs ?? '';
    console.log(`\n- [${f.category ?? 'other'}] ${String(when).slice(0, 16)}  ${platformOf(f)}  v${c.app?.version ?? '?'}${c.app?.gitSha ? `@${c.app.gitSha}` : ''}${c.app?.standalone ? '  (installed)' : ''}`);
    console.log(`    “${String(f.comment ?? '').replace(/\s+/g, ' ').slice(0, 300)}”`);
    if (c.lastSong) console.log(`    last song: ${c.lastSong.artist} – ${c.lastSong.title}`);
    const extras = [
      c.micPermission && `mic: ${c.micPermission}`,
      c.storagePersisted !== undefined && `storage persisted: ${c.storagePersisted}`,
      c.counts && `recent ${c.counts.recent}, favorites ${c.counts.favorites}, queued ratings ${c.counts.queuedRatings}`,
    ].filter(Boolean);
    if (extras.length) console.log(`    ${extras.join(' · ')}`);
    for (const e of (c.events ?? []).slice(-6)) {
      const { t, type, ...rest } = e;
      const at = t ? new Date(t * 1000).toISOString().slice(11, 19) : '';
      console.log(`      ${at} ${type} ${Object.entries(rest).map(([k, v]) => `${k}=${v}`).join(' ')}`);
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
