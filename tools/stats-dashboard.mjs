#!/usr/bin/env node
// Song statistics dashboard (for the developer, not the app's users): one self-contained HTML file.
//
//   npm run stats:dashboard               # fetch new log entries, write stats/dashboard.html and open it
//   npm run stats:dashboard -- --offline  # only what was fetched before (no request at all)
//   npm run stats:dashboard -- --no-open
//
// No Firestore reads. The data comes from:
//   * the function's log (Cloud Logging API; reading is free): `stat song` (every /song lookup: sources, time,
//     cache, what each site answered), `stat usage` (how a song was used in the app: time open / played, how far,
//     video, rating), `recognize`, `feedback` (ratings, comments, reports) and blocked-site marks;
//   * data/surprise-pool.json, the pool backup the daily GitHub job commits (taken from origin/main).
// Log entries are kept locally in stats/events.jsonl (not in git), so each run only fetches what is new and the
// history outlives the log's 30-day retention. Auth: the Firebase CLI login (see tools/firestore.mjs).
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { accessToken, defaultProject, ROOT } from './firestore.mjs';
import { collectCosts } from './costs.mjs';

const OUT_DIR = join(ROOT, 'stats');
const EVENTS_FILE = join(OUT_DIR, 'events.jsonl');
const LOCK_FILE = join(OUT_DIR, '.lock');
/** A lock older than this was left by a run that crashed. */
const LOCK_STALE_MS = 10 * 60_000;
const COSTS_FILE = join(OUT_DIR, 'costs.json');
const PRICES_FILE = join(OUT_DIR, 'prices.json');
const OUT_FILE = join(OUT_DIR, 'dashboard.html');
const TEMPLATE = join(ROOT, 'tools', 'stats-dashboard.html');
const POOL_FILE = join(ROOT, 'data', 'surprise-pool.json');
const LOG_RETENTION_DAYS = 30;
/** The Logging API allows 60 reads a minute per project: stay far below. */
const PAGE_GAP_MS = 1500;

/** Log message → short event kind kept in events.jsonl. */
export const KINDS = {
  'stat song': 'song',
  'stat usage': 'usage',
  'stat install': 'install',
  'stat player': 'player',
  recognize: 'rec',
  feedback: 'fb',
  'song incomplete': 'inc',
  'chord site marked as blocking our server: not requested any more': 'block',
  'stat video': 'yt',
  'stat pool': 'pool',
  // The background check of the Surprise pool: every round's results (approved / rejected / moved to the next site).
  'surprise round checked': 'check',
  // Chord sites: paused, marked temporarily / permanently, re-checked, unmarked; the marks after each job run.
  'stat site': 'site',
};

/** Kinds whose full log history (30 days) was fetched once; a kind added later is fetched back once. */
const BACKFILL_FILE = join(OUT_DIR, 'backfilled.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Daily usage from every stored month (oldest first), so the dashboard's period filter can reach back past this
 * month. The months' ranges don't overlap: counts are summed per day, stored sizes take the day's peak.
 */
export function costDays(months) {
  const add = (map, list = [], peak = false) => {
    for (const { day, v } of list) map.set(day, peak ? Math.max(map.get(day) ?? 0, v) : (map.get(day) ?? 0) + v);
  };
  const sorted = (map) => [...map].sort().map(([day, v]) => ({ day, v }));
  const reads = new Map();
  const writes = new Map();
  const youtube = new Map();
  const cpu = new Map();
  const registry = new Map();
  const entry = (map, key, fields) => {
    if (!map.has(key)) map.set(key, { ...fields, days: new Map() });
    return Object.assign(map.get(key), fields);
  };
  for (const { usage } of months) {
    add(reads, usage.firestore?.reads);
    add(writes, usage.firestore?.writes);
    add(youtube, usage.youtube);
    for (const s of usage.run?.services ?? []) {
      const e = entry(cpu, `${s.name}|${s.region}`, { name: s.name, region: s.region, deployed: s.deployed });
      add(e.days, s.dailyVcpu ?? (s.daily ?? []).map((d) => ({ ...d, v: d.v * s.cpu })));
    }
    for (const r of usage.artifactRegistry ?? []) {
      add(entry(registry, `${r.repository}|${r.location}`, { repository: r.repository, location: r.location }).days, r.daily, true);
    }
  }
  const list = (map) => [...map.values()].map((e) => ({ ...e, days: sorted(e.days) }));
  return { reads: sorted(reads), writes: sorted(writes), youtube: sorted(youtube), cpu: list(cpu), registry: list(registry) };
}

/** Events from the local copy, each log entry once (by its insertId). */
export function readEvents(file = EVENTS_FILE) {
  if (!existsSync(file)) return [];
  const seen = new Set();
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .flatMap((line) => {
      try {
        const event = JSON.parse(line);
        if (event._id && seen.has(event._id)) return [];
        if (event._id) seen.add(event._id);
        return [event];
      } catch {
        return [];
      }
    });
}

/** Log entries can arrive a few minutes after their timestamp: every fetch looks back this far (duplicates dropped). */
const LATE_ENTRIES_MS = 15 * 60_000;

/** A log entry → { _id, t, k, ...payload } (null for other messages). `_id` is the log's insertId (payloads have their own `id`). */
export function toEvent(entry) {
  const { message, ...data } = entry.jsonPayload ?? {};
  const k = KINDS[message];
  if (!k) return null;
  return { ...data, _id: entry.insertId, t: entry.timestamp, k };
}

function logFilter(since, messages = Object.keys(KINDS)) {
  return [
    'resource.type="cloud_run_revision"',
    // The API and the scheduled pool check (its proactive YouTube searches).
    'resource.labels.service_name=("api" OR "checksurprisesongs")',
    `jsonPayload.message=(${messages.map((m) => JSON.stringify(m)).join(' OR ')})`,
    `timestamp>="${since}"`,
  ].join(' AND ');
}

async function fetchNewEvents(known) {
  const project = defaultProject();
  const token = await accessToken();
  const last = known.reduce((max, e) => (e.t > max ? e.t : max), '');
  const oldest = new Date(Date.now() - LOG_RETENTION_DAYS * 86_400_000).toISOString();
  const lookBack = last ? new Date(Date.parse(last) - LATE_ENTRIES_MS).toISOString() : '';
  const since = lookBack && lookBack > oldest ? lookBack : oldest;
  const seen = new Set(known.map((e) => e._id));
  const fresh = [];
  let pages = 0;
  const fetchFrom = async (from, messages) => {
    let pageToken;
    do {
      if (pages > 0) await sleep(PAGE_GAP_MS);
      const body = { resourceNames: [`projects/${project}`], filter: logFilter(from, messages), orderBy: 'timestamp asc', pageSize: 1000, ...(pageToken ? { pageToken } : {}) };
      let res;
      for (let attempt = 0; ; attempt++) {
        res = await fetch('https://logging.googleapis.com/v2/entries:list', {
          method: 'POST',
          // The CLI's OAuth client belongs to another project: bill the quota to ours.
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'x-goog-user-project': project },
          body: JSON.stringify(body),
        });
        if (res.status !== 429 || attempt >= 1) break;
        console.error('Logging API quota: waiting a minute…');
        await sleep(61_000);
      }
      if (!res.ok) throw new Error(`Logging API ${res.status}: ${(await res.text()).slice(0, 300)}`);
      const data = await res.json();
      for (const entry of data.entries ?? []) {
        const event = toEvent(entry);
        if (event && !seen.has(event._id)) {
          seen.add(event._id);
          fresh.push(event);
        }
      }
      pageToken = data.nextPageToken;
      pages++;
    } while (pageToken);
  };
  // A kind added to KINDS after the first runs: its earlier entries (still in the log) are fetched once.
  const backfilled = existsSync(BACKFILL_FILE)
    ? JSON.parse(readFileSync(BACKFILL_FILE, 'utf8'))
    : Object.entries(KINDS).filter(([, k]) => known.some((e) => e.k === k)).map(([m]) => m);
  const newKinds = Object.keys(KINDS).filter((m) => !backfilled.includes(m));
  if (newKinds.length && since > oldest) await fetchFrom(oldest, newKinds);
  await fetchFrom(since);
  writeFileSync(BACKFILL_FILE, JSON.stringify(Object.keys(KINDS)));
  return { fresh, pages, since, backfilledKinds: newKinds };
}

/** Songs of a pool backup by key (same normalization as the server's poolKey). */
const normText = (s) => String(s ?? '').normalize('NFKD').replace(/[\u0591-\u05C7]/g, '').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
export const songKey = (title, artist) => `${normText(artist)}|${normText(title)}`.slice(0, 300);

/**
 * What changed between consecutive pool backups in git (free, no Firestore): songs added, removed, approved and
 * rejected, with the counts at each backup.
 */
export function poolHistory(snapshots) {
  const brief = (s) => ({ title: s.title, artist: s.artist, lang: s.lang, ...(s.reason ? { reason: s.reason } : {}), origin: s.origin });
  const out = [];
  let prev = null;
  for (const { at, sha, data } of snapshots) {
    const songs = new Map((data.songs ?? []).map((s) => [songKey(s.title, s.artist), s]));
    const count = (lang, status) => (data.songs ?? []).filter((s) => (!lang || s.lang === lang) && (!status || s.status === status)).length;
    const entry = {
      at,
      sha,
      total: songs.size,
      byStatus: Object.fromEntries(['ok', 'pending', 'rejected'].map((st) => [st, { all: count(null, st), he: count('he', st), en: count('en', st) }])),
    };
    if (prev) {
      entry.added = [];
      entry.removed = [];
      entry.approved = [];
      entry.rejected = [];
      for (const [key, s] of songs) {
        const before = prev.get(key);
        if (!before) entry.added.push(brief(s));
        else if (before.status !== s.status && s.status === 'ok') entry.approved.push(brief(s));
        else if (before.status !== s.status && s.status === 'rejected') entry.rejected.push(brief(s));
      }
      for (const [key, s] of prev) if (!songs.has(key)) entry.removed.push({ ...brief(s), status: s.status });
    }
    out.push(entry);
    prev = songs;
  }
  return out;
}

/** Every pool backup committed to origin/main, oldest first. */
function readPoolSnapshots() {
  try {
    const log = execFileSync('git', ['log', '--first-parent', '--format=%H %cI', 'origin/main', '--', 'data/surprise-pool.json'], { cwd: ROOT }).toString().trim();
    return log
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split(' '))
      .reverse()
      .flatMap(([sha, at]) => {
        try {
          return [{ sha: sha.slice(0, 7), at, data: JSON.parse(execFileSync('git', ['show', `${sha}:data/surprise-pool.json`], { cwd: ROOT, maxBuffer: 50e6 }).toString()) }];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
}

/** The latest pool backup: origin/main (the daily job commits it there), else the working copy. */
function readPool() {
  try {
    execFileSync('git', ['fetch', '-q', 'origin', 'main'], { cwd: ROOT, stdio: 'ignore', timeout: 30_000 });
    return { ...JSON.parse(execFileSync('git', ['show', 'origin/main:data/surprise-pool.json'], { cwd: ROOT, maxBuffer: 50e6 }).toString()), from: 'origin/main' };
  } catch {
    return existsSync(POOL_FILE) ? { ...JSON.parse(readFileSync(POOL_FILE, 'utf8')), from: 'working copy' } : { songs: [], from: 'missing' };
  }
}

/** JSON safe inside <script>. */
const embed = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

export function renderDashboard(template, data) {
  return template.replace('/*__DATA__*/null', () => embed(data));
}

function openFile(file) {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd', ['/c', 'start', '', file]] : process.platform === 'darwin' ? ['open', [file]] : ['xdg-open', [file]];
  spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
}

/** One run at a time: two runs at once would both add the same new entries. */
function takeLock() {
  try {
    if (existsSync(LOCK_FILE) && Date.now() - statSync(LOCK_FILE).mtimeMs > LOCK_STALE_MS) unlinkSync(LOCK_FILE);
    closeSync(openSync(LOCK_FILE, 'wx'));
    return () => rmSync(LOCK_FILE, { force: true });
  } catch {
    throw new Error('Another stats:dashboard run is in progress (stats/.lock). Wait for it to finish.');
  }
}

async function main() {
  const offline = process.argv.includes('--offline');
  mkdirSync(OUT_DIR, { recursive: true });
  const release = takeLock();
  try {
    await run(offline);
  } finally {
    release();
  }
}

async function run(offline) {
  const known = readEvents();
  if (!offline) {
    const { fresh, pages, since, backfilledKinds } = await fetchNewEvents(known);
    known.push(...fresh);
    // Rewritten whole (deduplicated), via a temporary file so an interrupted run can't leave half a file.
    writeFileSync(`${EVENTS_FILE}.tmp`, known.map((e) => JSON.stringify(e)).join('\n') + '\n');
    renameSync(`${EVENTS_FILE}.tmp`, EVENTS_FILE);
    console.log(`Log: ${fresh.length} new entries since ${since} (${pages} request${pages === 1 ? '' : 's'}).`);
    if (backfilledKinds.length) console.log(`Fetched the last ${LOG_RETENTION_DAYS} days of: ${backfilledKinds.join(', ')}.`);
  }
  const pool = readPool();
  const poolChanges = poolHistory(readPoolSnapshots());
  // Costs: this month's usage from Cloud Monitoring and list prices; one snapshot per month is kept.
  const history = existsSync(COSTS_FILE) ? JSON.parse(readFileSync(COSTS_FILE, 'utf8')) : { months: {} };
  if (!offline) {
    try {
      const costs = await collectCosts({ token: await accessToken(), project: defaultProject(), cacheFile: PRICES_FILE });
      history.months[costs.month] = costs;
      writeFileSync(COSTS_FILE, JSON.stringify(history));
      console.log(`Costs: $${costs.cost.toFixed(2)} so far this month, ~$${costs.projectedCost.toFixed(2)} by its end.`);
    } catch (error) {
      console.error(`Costs not updated: ${error.message ?? error}`);
    }
  }
  const months = Object.keys(history.months).sort();
  const counts = Object.fromEntries(Object.values(KINDS).map((k) => [k, known.filter((e) => e.k === k).length]));
  console.log(`Events: ${known.length} ${JSON.stringify(counts)}; pool: ${pool.songs.length} songs (${pool.from}).`);
  const html = renderDashboard(readFileSync(TEMPLATE, 'utf8'), {
    generatedAt: new Date().toISOString(),
    events: known,
    pool: pool.songs,
    poolFrom: pool.from,
    poolHistory: poolChanges,
    costs: months.length ? history.months[months.at(-1)] : null,
    costDays: costDays(months.map((m) => history.months[m])),
    costHistory: months.map((m) => ({ month: m, cost: history.months[m].cost, projectedCost: history.months[m].projectedCost, at: history.months[m].at })),
  });
  writeFileSync(OUT_FILE, html);
  console.log(`Wrote ${OUT_FILE}`);
  if (!process.argv.includes('--no-open')) openFile(OUT_FILE);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
