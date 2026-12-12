// Costs of the Google Cloud / Firebase project for the statistics dashboard: this month's usage against each free
// tier, the cost beyond it, and a projection to the month's end. Read-only and free: Cloud Monitoring metrics, the
// Cloud Run / Cloud Build / Cloud Scheduler admin APIs and the Cloud Billing price catalog (cached for 30 days).
// No Firestore reads. Actual billed amounts are not available without a BigQuery billing export, so costs are
// computed from usage × list price (an estimate; free tiers are per billing account, this project is its only user).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const DAY = 86_400_000;
const GiB = 1024 ** 3;
/** Region → city as used in price catalog descriptions. */
const CITY = { 'europe-west1': 'Belgium', 'me-west1': 'Tel Aviv', 'us-central1': 'Iowa', 'europe-west4': 'Netherlands' };
const CATALOG = {
  appEngine: 'F17B-412E-CB64',
  run: '152E-C115-5142',
  logging: '5490-F7B7-8DF6',
  ar: '149C-F9EC-3994',
  storage: '95FF-2EF5-5EA1',
  build: '8B5D-EF7D-EB12',
  scheduler: '1F14-4801-0E16',
  hosting: '2662-232A-AC11',
};
const PRICE_TTL_MS = 30 * DAY;

const money = (u) => Number(u?.units || 0) + (u?.nanos || 0) / 1e9;

async function api(url, headers) {
  const res = await fetch(url, { headers });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}: ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}

async function skus(serviceId, headers) {
  const all = [];
  let token = '';
  do {
    const page = await api(`https://cloudbilling.googleapis.com/v1/services/${serviceId}/skus?pageSize=5000${token ? `&pageToken=${token}` : ''}`, headers);
    all.push(...(page.skus ?? []));
    token = page.nextPageToken ?? '';
  } while (token);
  return all;
}

/** First SKU whose description matches one of the patterns (in order): its paid price and the free amount before it. */
function pick(list, patterns) {
  for (const re of patterns) {
    const sku = list.find((s) => re.test(s.description));
    if (!sku) continue;
    const expr = sku.pricingInfo[0].pricingExpression;
    const tiers = expr.tieredRates.map((t) => ({ start: t.startUsageAmount ?? 0, price: money(t.unitPrice) }));
    const paid = tiers.at(-1);
    return { sku: sku.description, unit: expr.usageUnit, price: paid.price, free: tiers[0].price === 0 && tiers.length > 1 ? paid.start : 0 };
  }
  return null;
}

/** List prices for the project's regions, from the catalog (cached in `cacheFile`). */
export async function loadPrices(headers, { firestoreRegion, functionsRegion, cacheFile }) {
  if (cacheFile && existsSync(cacheFile)) {
    const cached = JSON.parse(readFileSync(cacheFile, 'utf8'));
    if (Date.now() - Date.parse(cached.at) < PRICE_TTL_MS && cached.firestoreRegion === firestoreRegion) return cached;
  }
  const fsCity = CITY[firestoreRegion];
  const exact = (name) => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
  const regional = (name, city) => [...(city ? [exact(`${name} ${city}`)] : []), exact(name)];
  const [appEngine, run, logging, ar, storage, build, scheduler, hosting] = await Promise.all(
    Object.values(CATALOG).map((id) => skus(id, headers)),
  );
  const prices = {
    firestoreReads: pick(appEngine, regional('Cloud Datastore Read Ops', fsCity)),
    firestoreWrites: pick(appEngine, regional('Cloud Datastore Entity Writes', fsCity)),
    firestoreDeletes: pick(appEngine, regional('Cloud Datastore Entity Deletes', fsCity)),
    firestoreStorage: pick(appEngine, regional('Cloud Datastore Storage', fsCity)),
    runRequests: pick(run, [exact('Requests')]),
    runCpu: pick(run, [exact('Services CPU (Request-based billing)')]),
    runMemory: pick(run, [exact('Services Memory (Request-based billing)')]),
    runEgress: pick(run, [exact('Cloud Run Network Internet Data Transfer Out MiddleEast to MiddleEast'), /^Cloud Run Network Internet Data Transfer Out Intercontinental \(Excl/]),
    logging: pick(logging, [exact('Log Storage cost')]),
    artifactRegistry: pick(ar, [exact('Artifact Registry Storage')]),
    storage: Object.fromEntries(
      Object.entries(CITY).map(([region, city]) => [region, pick(storage, [exact(`Standard Storage ${city}`)])]),
    ),
    build: pick(build, [exact('Build time e2-standard-2')]),
    scheduler: pick(scheduler, [exact('Jobs')]),
    hostingTransfer: pick(hosting, [exact('Outgoing Bandwidth')]),
    hostingStorage: pick(hosting, [exact('Storage')]),
  };
  for (const key of ['firestoreReads', 'firestoreWrites', 'firestoreDeletes', 'firestoreStorage']) {
    if (prices[key]) prices[key].regional = Boolean(fsCity && prices[key].sku.endsWith(fsCity));
  }
  const result = { at: new Date().toISOString(), firestoreRegion, functionsRegion, prices };
  if (cacheFile) writeFileSync(cacheFile, JSON.stringify(result, null, 1));
  return result;
}

/** Values of one metric this month, per group, in `period`-second buckets (aligned to the interval's end). */
async function series(headers, project, type, { start, end, aligner = 'ALIGN_SUM', group = [], extra = '', period = 86400 }) {
  const params = new URLSearchParams({
    filter: `metric.type="${type}"${extra}`,
    'interval.startTime': start.toISOString(),
    'interval.endTime': end.toISOString(),
    'aggregation.alignmentPeriod': `${period}s`,
    'aggregation.perSeriesAligner': aligner,
    'aggregation.crossSeriesReducer': aligner === 'ALIGN_SUM' ? 'REDUCE_SUM' : 'REDUCE_MAX',
  });
  for (const g of group) params.append('aggregation.groupByFields', g);
  const data = await api(`https://monitoring.googleapis.com/v3/projects/${project}/timeSeries?${params}`, headers);
  return (data.timeSeries ?? []).map((s) => ({
    labels: { ...s.metric.labels, ...s.resource.labels },
    points: s.points
      .map((p) => ({ t: p.interval.endTime, start: p.interval.startTime, v: Number(p.value.int64Value ?? p.value.doubleValue ?? 0) }))
      .reverse(),
  }));
}

const total = (list) => list.reduce((sum, s) => sum + s.points.reduce((a, p) => a + p.v, 0), 0);
const latest = (s) => s.points.at(-1)?.v ?? 0;
const average = (s) => (s.points.length ? s.points.reduce((a, p) => a + p.v, 0) / s.points.length : 0);
const israelDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Daily free quotas (Firestore, Hosting, YouTube) reset at midnight Pacific time (10:00 / 09:00 in Israel). */
const quotaDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });
const middle = (point) => {
  const end = Date.parse(point.t);
  const start = point.start ? Date.parse(point.start) : end;
  return new Date((start + end) / 2);
};
/** The Israel calendar day of a bucket (by its middle: hourly buckets fall on the right day). */
export function dayOf(point) {
  return israelDate.format(middle(point));
}
/**
 * Daily totals across all series: by Israel calendar day, or (`quota`) by the quota day that resets at midnight
 * Pacific time – the day a daily free quota is counted on. Quota days are marked so the projection uses them right.
 */
function daily(list, { quota = false } = {}) {
  const days = new Map();
  for (const s of list) {
    for (const p of s.points) {
      const day = (quota ? quotaDate : israelDate).format(middle(p));
      days.set(day, (days.get(day) ?? 0) + p.v);
    }
  }
  return [...days].sort().map(([day, v]) => ({ day, v, ...(quota ? { quota: true } : {}) }));
}

/** The highest value of a stored amount on each Israel calendar day. */
function dailyPeak(s) {
  const days = new Map();
  for (const p of s.points) {
    const day = israelDate.format(middle(p));
    days.set(day, Math.max(days.get(day) ?? 0, p.v));
  }
  return [...days].sort().map(([day, v]) => ({ day, v }));
}

/** Milliseconds since midnight in `timeZone`. */
function sinceMidnight(now, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23' })
      .formatToParts(new Date(now))
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, Number(p.value)]),
  );
  return ((parts.hour * 60 + parts.minute) * 60 + parts.second) * 1000;
}

async function cloudBuildMinutes(headers, project, regions, since) {
  let minutes = 0;
  let builds = 0;
  for (const region of [...regions, 'global']) {
    const base = region === 'global' ? `projects/${project}` : `projects/${project}/locations/${region}`;
    let token = '';
    do {
      const params = new URLSearchParams({ pageSize: '500', filter: `create_time>"${since.toISOString()}"`, ...(token ? { pageToken: token } : {}) });
      const page = await api(`https://cloudbuild.googleapis.com/v1/${base}/builds?${params}`, headers).catch(() => ({}));
      for (const b of page.builds ?? []) {
        builds++;
        if (b.startTime && b.finishTime) minutes += Math.ceil((Date.parse(b.finishTime) - Date.parse(b.startTime)) / 60_000);
      }
      token = page.nextPageToken ?? '';
    } while (token);
  }
  return { minutes, builds };
}

/**
 * Line items. kind: 'daily' (free amount per day, e.g. Firestore reads), 'monthly' (per month), 'level' (stored
 * amount, billed per unit-month), 'quota' (a free quota that blocks instead of billing), 'free' (no cost at all).
 */
function item(fields) {
  return { cost: 0, projectedCost: 0, ...fields };
}

function price(entry, fallback = { price: 0, free: 0, unit: '' }) {
  return entry ?? fallback;
}

/** Computes every line item from the measured usage and the list prices. */
export function computeCosts(usage, prices, { now = Date.now(), monthStart, daysInMonth }) {
  const elapsed = Math.max(0.01, (now - monthStart) / DAY);
  const scale = daysInMonth / elapsed;
  const remaining = Math.max(0, daysInMonth - elapsed);
  // The month's end is projected from the current pace: today's when 4+ hours of it have passed, else the last 3 full
  // days. "Today" is the Israel day, or the quota day (from midnight Pacific) for daily-quota series.
  const todayOf = (quota) => (quota ? quotaDate : israelDate).format(new Date(now));
  const shareOf = (quota) => sinceMidnight(now, quota ? 'America/Los_Angeles' : 'Asia/Jerusalem') / DAY;
  const recent = (days, f = (v) => v) => {
    const quota = Boolean(days[0]?.quota);
    const today = todayOf(quota);
    const todayShare = shareOf(quota);
    const last = days.at(-1);
    if (last && last.day === today && todayShare >= 4 / 24) return f(last.v / todayShare);
    const full = days.filter((d) => d.day !== today).slice(-3);
    return full.length ? full.reduce((a, d) => a + f(d.v), 0) / full.length : 0;
  };
  const P = prices.prices;
  const items = [];

  const dailyItem = (group, name, unit, days, freePerDay, p, extra = {}) => {
    const used = days.reduce((a, d) => a + d.v, 0);
    const excess = days.reduce((a, d) => a + Math.max(0, d.v - freePerDay), 0);
    const peak = days.reduce((m, d) => Math.max(m, d.v), 0);
    const cost = excess * p.price;
    items.push(item({
      group, name, unit, kind: 'daily', used, projected: used + recent(days) * remaining, free: freePerDay, freeLabel: 'ליום', peak,
      share: freePerDay ? peak / freePerDay : 0, cost, projectedCost: cost + recent(days, (v) => Math.max(0, v - freePerDay)) * p.price * remaining,
      price: p.price, sku: p.sku, days, ...extra,
    }));
  };
  const monthlyItem = (group, name, unit, used, free, p, extra = {}, ratePerDay = null) => {
    const projected = ratePerDay === null ? used * scale : used + ratePerDay * remaining;
    items.push(item({
      group, name, unit, kind: 'monthly', used, projected, free, freeLabel: 'לחודש', share: free ? projected / free : projected > 0 ? Infinity : 0,
      cost: Math.max(0, used - free) * p.price, projectedCost: Math.max(0, projected - free) * p.price, price: p.price, sku: p.sku, ...extra,
    }));
  };
  /** Stored amount: `size` = the average so far (what was billed), `nowSize` = today's size (the rest of the month). */
  const levelItem = (group, name, unit, size, free, p, extra = {}, nowSize = size) => {
    const cost = (Math.max(0, size - free) * p.price) / scale;
    const projectedCost = cost + (Math.max(0, nowSize - free) * p.price * remaining) / daysInMonth;
    items.push(item({
      group, name, unit, kind: 'level', used: size, projected: nowSize, free, freeLabel: 'אחסון', share: free ? nowSize / free : nowSize > 0 ? Infinity : 0,
      cost, projectedCost, price: p.price, sku: p.sku, ...extra,
    }));
  };

  // Firestore (free amounts are per day; storage per month).
  const fsRegional = (p) => (p && !p.regional ? { note: 'מחיר כללי (בקטלוג אין מחיר נפרד לאזור) – הערכה עליונה' } : {});
  dailyItem('Firestore', 'קריאות מסמכים', 'קריאות', usage.firestore.reads, 50_000, price(P.firestoreReads), fsRegional(P.firestoreReads));
  dailyItem('Firestore', 'כתיבות מסמכים', 'כתיבות', usage.firestore.writes, 20_000, price(P.firestoreWrites), fsRegional(P.firestoreWrites));
  dailyItem('Firestore', 'מחיקות מסמכים', 'מחיקות', usage.firestore.deletes, 20_000, price(P.firestoreDeletes), fsRegional(P.firestoreDeletes));
  levelItem('Firestore', 'אחסון נתונים', 'GiB', usage.firestore.storageBytes / GiB, 1, price(P.firestoreStorage), fsRegional(P.firestoreStorage));

  // Cloud Run (Cloud Functions v2): requests, CPU and memory while handling requests, outbound traffic.
  const services = usage.run.services;
  const label = (s) => `${s.name} (${s.region})`;
  // Services that no longer exist add nothing from now on. The pace is per vCPU / GiB already (each revision's setting).
  const paceOf = (s, days) => (s.deployed ? recent(days ?? []) : 0);
  const vcpuOf = (s) => s.vcpuSeconds ?? s.seconds * s.cpu;
  const gibOf = (s) => s.gibSeconds ?? s.seconds * s.memoryGiB;
  monthlyItem('Cloud Functions', 'בקשות', 'בקשות', services.reduce((a, s) => a + s.requests, 0), 2_000_000, price(P.runRequests));
  monthlyItem('Cloud Functions', 'זמן מעבד', 'vCPU-שניות', services.reduce((a, s) => a + vcpuOf(s), 0), 180_000, price(P.runCpu), {
    breakdown: services.map((s) => ({ name: label(s), value: vcpuOf(s), perDay: paceOf(s, s.dailyVcpu), note: `היום: ${s.cpu} vCPU` })),
  }, services.reduce((a, s) => a + paceOf(s, s.dailyVcpu), 0));
  monthlyItem('Cloud Functions', 'זיכרון', 'GiB-שניות', services.reduce((a, s) => a + gibOf(s), 0), 360_000, price(P.runMemory), {
    breakdown: services.map((s) => ({ name: label(s), value: gibOf(s), perDay: paceOf(s, s.dailyGib), note: `היום: ${s.memoryGiB} GiB` })),
  }, services.reduce((a, s) => a + paceOf(s, s.dailyGib), 0));
  monthlyItem('Cloud Functions', 'תעבורה יוצאת', 'GiB', services.reduce((a, s) => a + s.sentBytes, 0) / GiB, 0, price(P.runEgress), {
    note: 'הערכה עליונה: המכסה החינמית (1 GiB) רק מצפון אמריקה; חלק מהתעבורה פנימית לגוגל וחינמית',
  });

  // Cloud Logging, Artifact Registry, Cloud Storage, Cloud Build, Cloud Scheduler.
  monthlyItem('Cloud Logging', 'קליטת לוגים', 'GiB', usage.logging.monthlyBytes / GiB, 50, price(P.logging), { note: 'שמירה 30 יום – חינם' });
  const registryNow = usage.registryNow ? usage.registryNow.reduce((a, r) => a + r.bytes, 0) / 1e9 : undefined;
  levelItem('Artifact Registry', 'אחסון תמונות של הפונקציות', 'GB', usage.artifactRegistry.reduce((a, r) => a + r.bytes, 0) / 1e9, 0.5, price(P.artifactRegistry), {
    breakdown: usage.artifactRegistry.map((r) => ({ name: `${r.repository} (${r.location})`, value: r.bytes / 1e9 })),
    note: 'שימוש = ממוצע החודש; צפי = הגודל היום (מדיניות ניקוי יומית משאירה רק את התמונות האחרונות)',
  }, registryNow);
  for (const b of usage.storage) {
    levelItem('Cloud Storage', `דלי ${b.bucket}`, 'GB', b.bytes / 1e9, b.region.startsWith('us-') ? 5 : 0, price(P.storage?.[b.region]), {}, (b.now ?? b.bytes) / 1e9);
  }
  monthlyItem('Cloud Build', 'דקות בנייה (פריסת פונקציות)', 'דקות', usage.build.minutes, 2_500, price(P.build), { note: `${usage.build.builds} בניות החודש` });
  items.push(item({
    group: 'Cloud Scheduler', name: 'משימות מתוזמנות', unit: 'משימות', kind: 'monthly', used: usage.scheduler.jobs, projected: usage.scheduler.jobs, free: 3, freeLabel: 'משימות',
    share: usage.scheduler.jobs / 3, cost: (Math.max(0, usage.scheduler.jobs - 3) * 0.1) / scale, projectedCost: Math.max(0, usage.scheduler.jobs - 3) * 0.1, price: 0.1,
    note: usage.scheduler.names.join(', '),
  }));

  // Firebase Hosting: 360 MB a day of transfer, 10 GB storage.
  dailyItem('Firebase Hosting', 'תעבורה (האתר וה-API דרכו)', 'MB', usage.hosting.sent.map((d) => ({ ...d, v: d.v / 1e6 })), 360, { price: price(P.hostingTransfer).price / 1000 * 1e9 / GiB, sku: P.hostingTransfer?.sku });
  levelItem('Firebase Hosting', 'אחסון גרסאות האתר', 'GB', usage.hosting.storageBytes / 1e9, 10, price(P.hostingStorage));

  // Quotas that block instead of billing, and free services.
  const ytPeak = usage.youtube.reduce((m, d) => Math.max(m, d.v), 0);
  items.push(item({
    group: 'YouTube Data API', name: 'יחידות מכסה (חיפוש 100, פרטי סרטון 1)', unit: 'יחידות', kind: 'quota', used: usage.youtube.reduce((a, d) => a + d.v, 0), free: 10_000, freeLabel: 'ליום',
    peak: ytPeak, share: ytPeak / 10_000, days: usage.youtube, note: 'אין חיוב: מעבר למכסה – YouTube מסרב והאפליקציה עוברת לחיפוש בדף התוצאות',
  }));
  for (const [group, name, note] of [
    ['Shazam', 'זיהוי שירים', 'ממשק לא רשמי, ללא מפתח'],
    ['iTunes / LRCLIB', 'חיפוש, משך שיר, מילים', 'ממשקים ציבוריים חינמיים'],
    ['אתרי אקורדים', 'Tab4U, Ultimate Guitar, תווים לכולם, Unichord, Tabs4Acoustic', 'דפים ציבוריים, בקצב מוגבל'],
    ['Google Analytics', 'סטטיסטיקת שימוש', 'חינמי'],
    ['GitHub Actions', 'בדיקות, פריסה וגיבוי יומי', 'ריפו ציבורי – דקות ללא הגבלה'],
    ['דומיין', 'chordear.web.app', 'תת-דומיין חינמי של Firebase'],
  ]) items.push(item({ group, name, kind: 'free', note }));

  const cost = items.reduce((a, i) => a + i.cost, 0);
  const projectedCost = items.reduce((a, i) => a + i.projectedCost, 0);
  return { items, cost, projectedCost, elapsedDays: elapsed, daysInMonth };
}

/** Measures this month's usage and computes the costs. */
export async function collectCosts({ token, project, cacheFile }) {
  const headers = { Authorization: `Bearer ${token}`, 'x-goog-user-project': project };
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const range = { start, end: now };

  const db = await api(`https://firestore.googleapis.com/v1/projects/${project}/databases/(default)`, headers).catch(() => ({}));
  const firestoreRegion = db.locationId ?? 'europe-west1';
  const runRegions = new Set();
  const runConfig = new Map();
  // Counts are read hourly and summed per Israel calendar day (daily buckets would be rolling 24-hour windows).
  const hourly = { ...range, period: 3600 };
  const [reads, writes, deletes, fsStorage, requests, seconds, sent, logs, ar, gcs, hostingSent, hostingStorage, youtube] = await Promise.all([
    series(headers, project, 'firestore.googleapis.com/document/read_count', hourly),
    series(headers, project, 'firestore.googleapis.com/document/write_count', hourly),
    series(headers, project, 'firestore.googleapis.com/document/delete_count', hourly),
    series(headers, project, 'firestore.googleapis.com/storage/data_and_index_storage_bytes', { ...range, aligner: 'ALIGN_MAX' }),
    series(headers, project, 'run.googleapis.com/request_count', { ...hourly, group: ['resource.label.service_name', 'resource.label.location'] }),
    series(headers, project, 'run.googleapis.com/container/billable_instance_time', {
      ...range,
      // Hourly and per revision: each hour is billed at the CPU / memory of the revision that ran then.
      period: 3600,
      group: ['resource.label.service_name', 'resource.label.location', 'resource.label.revision_name'],
    }),
    series(headers, project, 'run.googleapis.com/container/network/sent_bytes_count', { ...hourly, group: ['resource.label.service_name', 'resource.label.location'] }),
    series(headers, project, 'logging.googleapis.com/billing/monthly_bytes_ingested', { ...range, aligner: 'ALIGN_MAX' }),
    series(headers, project, 'artifactregistry.googleapis.com/repository/size', { ...range, period: 21600, aligner: 'ALIGN_MAX', group: ['resource.label.repository_id', 'resource.label.location'] }),
    series(headers, project, 'storage.googleapis.com/storage/total_bytes', { ...range, aligner: 'ALIGN_MAX', group: ['resource.label.bucket_name', 'resource.label.location'] }),
    series(headers, project, 'firebasehosting.googleapis.com/network/sent_bytes_count', hourly),
    series(headers, project, 'firebasehosting.googleapis.com/storage/total_bytes', { ...range, aligner: 'ALIGN_MAX' }),
    series(headers, project, 'serviceruntime.googleapis.com/api/request_count', { ...hourly, group: ['resource.label.method'], extra: ' AND resource.labels.service="youtube.googleapis.com"' }),
  ]);
  for (const s of [...requests, ...seconds]) runRegions.add(s.labels.location);
  const limitsOf = (resources) => {
    const limits = resources?.limits ?? {};
    const mem = /^(\d+(?:\.\d+)?)(Mi|Gi)$/.exec(limits.memory ?? '');
    return { cpu: Number(limits.cpu ?? 1) || 1, memoryGiB: mem ? Number(mem[1]) / (mem[2] === 'Mi' ? 1024 : 1) : 0.5 };
  };
  /** CPU / memory per revision (`service|region|revision`). */
  const revisionConfig = new Map();
  for (const region of runRegions) {
    const list = await api(`https://run.googleapis.com/v2/projects/${project}/locations/${region}/services`, headers).catch(() => ({}));
    for (const svc of list.services ?? []) {
      const name = svc.name.split('/').pop();
      runConfig.set(`${name}|${region}`, limitsOf(svc.template?.containers?.[0]?.resources));
      const revisions = await api(`https://run.googleapis.com/v2/${svc.name}/revisions?pageSize=200`, headers).catch(() => ({}));
      for (const rev of revisions.revisions ?? []) {
        revisionConfig.set(`${name}|${region}|${rev.name.split('/').pop()}`, limitsOf(rev.containers?.[0]?.resources));
      }
    }
  }
  const keyOf = (s) => `${s.labels.service_name}|${s.labels.location}`;
  const serviceKeys = [...new Set([...requests, ...seconds, ...sent].map(keyOf))];
  const of = (list, key) => list.filter((s) => keyOf(s) === key);
  // Instance seconds × the revision's vCPU / GiB (a deleted service's revisions are unknown: 1 vCPU, 512 MiB).
  const scaled = (key, field) =>
    of(seconds, key).map((s) => {
      const config = revisionConfig.get(`${key}|${s.labels.revision_name}`) ?? { cpu: 1, memoryGiB: 0.5 };
      return { ...s, points: s.points.map((p) => ({ ...p, v: p.v * config[field] })) };
    });
  const runServices = serviceKeys.map((key) => {
    const [name, region] = key.split('|');
    const vcpu = scaled(key, 'cpu');
    const gib = scaled(key, 'memoryGiB');
    return {
      name,
      region,
      requests: total(of(requests, key)),
      seconds: total(of(seconds, key)),
      vcpuSeconds: total(vcpu),
      gibSeconds: total(gib),
      sentBytes: total(of(sent, key)),
      cpu: runConfig.get(key)?.cpu ?? 1,
      memoryGiB: runConfig.get(key)?.memoryGiB ?? 0.5,
      deployed: runConfig.has(key),
      daily: daily(of(seconds, key)),
      dailyVcpu: daily(vcpu),
      dailyGib: daily(gib),
    };
  });
  const activeRegions = new Set(runServices.filter((s) => s.deployed).map((s) => s.region));

  const schedulerJobs = [];
  for (const region of activeRegions) {
    const list = await api(`https://cloudscheduler.googleapis.com/v1/projects/${project}/locations/${region}/jobs`, headers).catch(() => ({}));
    for (const job of list.jobs ?? []) schedulerJobs.push(`${job.name.split('/').pop()} (${job.schedule})`);
  }

  const usage = {
    firestore: { reads: daily(reads, { quota: true }), writes: daily(writes, { quota: true }), deletes: daily(deletes, { quota: true }), storageBytes: fsStorage.reduce((a, s) => a + latest(s), 0) },
    run: { services: runServices },
    logging: { monthlyBytes: logs.reduce((m, s) => Math.max(m, latest(s)), 0) },
    // Stored amounts are billed by the month's average (GB-months); the daily points are each day's peak.
    artifactRegistry: ar.map((s) => ({ repository: s.labels.repository_id, location: s.labels.location, bytes: average(s), now: latest(s), daily: dailyPeak(s) })),
    storage: gcs.map((s) => ({ bucket: s.labels.bucket_name, region: (s.labels.location ?? '').toLowerCase(), bytes: average(s), now: latest(s) })),
    build: await cloudBuildMinutes(headers, project, runRegions, start),
    scheduler: { jobs: schedulerJobs.length, names: schedulerJobs },
    hosting: { sent: daily(hostingSent, { quota: true }), storageBytes: hostingStorage.reduce((a, s) => a + latest(s), 0) },
    youtube: (() => {
      // Quota units: search.list 100, videos.list 1.
      const units = youtube.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p, v: p.v * (/Search/i.test(s.labels.method) ? 100 : 1) })) }));
      return daily(units, { quota: true });
    })(),
  };
  // Current sizes from the registry itself (the metric's daily points are peaks before the daily cleanup).
  const registry = [];
  for (const region of new Set(usage.artifactRegistry.map((r) => r.location))) {
    const list = await api(`https://artifactregistry.googleapis.com/v1/projects/${project}/locations/${region}/repositories`, headers).catch(() => ({}));
    for (const listed of list.repositories ?? []) {
      // The list leaves out the cleanup policies: read the repository itself.
      const repo = await api(`https://artifactregistry.googleapis.com/v1/${listed.name}`, headers).catch(() => listed);
      registry.push({ region, repository: listed.name.split('/').pop(), bytes: Number(repo.sizeBytes ?? 0), cleanup: Object.keys(repo.cleanupPolicies ?? {}).length > 0 && !repo.cleanupPolicyDryRun });
    }
  }
  usage.registryNow = registry;
  const prices = await loadPrices(headers, { firestoreRegion, functionsRegion: [...activeRegions][0], cacheFile });
  const computed = computeCosts(usage, prices, { now: now.getTime(), monthStart: start.getTime(), daysInMonth });

  // The billing account's budget alerts (Budget API; needs the billing account, best effort).
  let budget = null;
  try {
    const info = await api(`https://cloudbilling.googleapis.com/v1/projects/${project}/billingInfo`, headers);
    const list = await api(`https://billingbudgets.googleapis.com/v1/${info.billingAccountName}/budgets`, headers);
    const b = list.budgets?.[0];
    if (b?.amount?.specifiedAmount) {
      budget = {
        name: b.displayName ?? '',
        amount: money(b.amount.specifiedAmount),
        currency: b.amount.specifiedAmount.currencyCode,
        thresholds: (b.thresholdRules ?? []).map((t) => ({ percent: t.thresholdPercent, forecast: t.spendBasis === 'FORECASTED_SPEND' })),
      };
    }
  } catch {
    // Not available: the dashboard shows the cost without the budget.
  }

  // Things worth acting on.
  const notes = [];
  const oldRegions = [...new Set([...usage.artifactRegistry.map((r) => r.location), ...usage.storage.map((b) => b.region)])].filter(
    (r) => r && !runServices.some((s) => s.deployed && s.region === r),
  );
  for (const region of oldRegions) {
    const bytes =
      registry.filter((r) => r.region === region).reduce((a, r) => a + r.bytes, 0) +
      usage.storage.filter((b) => b.region === region).reduce((a, b) => a + b.now, 0);
    if (bytes > 50e6) notes.push(`שאריות מהאזור הקודם ${region} (${(bytes / 1e9).toFixed(2)} GB תמונות וקבצי פריסה) – אין שם פונקציה פעילה, אפשר למחוק.`);
  }
  const noCleanup = registry.filter((r) => !r.cleanup && r.bytes > 0.1e9);
  if (noCleanup.length) notes.push(`אין מדיניות ניקוי לתמונות הפונקציות ב-${noCleanup.map((r) => r.region).join(', ')}: \`firebase functions:artifacts:setpolicy\` תשאיר רק את האחרונות.`);
  for (const s of runServices.filter((x) => !x.deployed && x.seconds > 0)) notes.push(`השירות ${s.name} (${s.region}) רץ החודש ואינו קיים עוד (נמחק או עבר אזור) – העלות שלו כבר מאחורינו.`);
  if (![...activeRegions].includes(firestoreRegion)) notes.push(`Firestore נמצא ב-${firestoreRegion} והפונקציות ב-${[...activeRegions].join(', ')}: כל קריאה חוצה אזור (זמן תגובה; התעבורה עד 10 GiB לחודש חינם).`);
  const cpuPerDayFree = 180_000 / daysInMonth;
  for (const s of runServices.filter((x) => x.deployed)) {
    const perDay = computed.items.find((i) => i.name === 'זמן מעבד')?.breakdown?.find((b) => b.name === `${s.name} (${s.region})`)?.perDay ?? 0;
    if (perDay > 0.5 * cpuPerDayFree) {
      notes.push(`השירות ${s.name} צורך ${Math.round(perDay / 60)} דקות vCPU ביום (המכסה החינמית: ${Math.round(cpuPerDayFree / 60)} ליום לכל השירותים יחד). השירות מחויב גם על זמן ההמתנה בתוך בקשה, למשל המתנה בין בקשות לאתרים.`);
    }
  }

  return {
    at: now.toISOString(),
    month: now.toISOString().slice(0, 7),
    project,
    firestoreRegion,
    regions: [...activeRegions],
    pricesAt: prices.at,
    usage,
    ...computed,
    notes,
    budget,
  };
}
