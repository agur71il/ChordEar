#!/usr/bin/env node
// Status of the "Surprise me" pool: songs per language and status, and how many were checked lately.
//
//   npm run surprise:status            # checked in the last hour
//   npm run surprise:status -- --hours 6
//
// Uses Firestore count queries (about one read per 1,000 songs counted), not a read of every song.
// Auth: see tools/firestore.mjs.
import { accessToken, defaultProject } from './firestore.mjs';

const hoursArg = process.argv.indexOf('--hours');
const hours = hoursArg > 0 ? Number(process.argv[hoursArg + 1]) || 1 : 1;
const project = defaultProject();
const token = await accessToken();
const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`;

const eq = (field, value) => ({ fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value } });
async function count(filters) {
  const where = filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters } };
  const res = await fetch(`${base}:runAggregationQuery`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredAggregationQuery: {
        structuredQuery: { from: [{ collectionId: 'surprise' }], ...(filters.length ? { where } : {}) },
        aggregations: [{ alias: 'n', count: {} }],
      },
    }),
  });
  if (!res.ok) throw new Error(`Firestore ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const [row] = await res.json();
  return Number(row?.result?.aggregateFields?.n?.integerValue ?? 0);
}

const STATUSES = ['ok', 'pending', 'rejected'];
const LANGS = ['he', 'en'];
const since = Date.now() - hours * 60 * 60_000;
const [cells, total, recent] = await Promise.all([
  Promise.all(LANGS.flatMap((lang) => STATUSES.map((status) => count([eq('lang', { stringValue: lang }), eq('status', { stringValue: status })])))),
  count([]),
  Promise.all(
    STATUSES.filter((s) => s !== 'pending').map((status) =>
      count([eq('status', { stringValue: status }), { fieldFilter: { field: { fieldPath: 'checkedAt' }, op: 'GREATER_THAN_OR_EQUAL', value: { integerValue: String(since) } } }]),
    ),
  ),
]);

const at = (lang, status) => cells[LANGS.indexOf(lang) * STATUSES.length + STATUSES.indexOf(status)];
const rows = [['', ...STATUSES, 'total'], ...LANGS.map((lang) => [lang, ...STATUSES.map((s) => at(lang, s)), STATUSES.reduce((n, s) => n + at(lang, s), 0)])];
rows.push(['all', ...STATUSES.map((s) => LANGS.reduce((n, l) => n + at(l, s), 0)), total]);
const width = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
console.log(`"Surprise me" pool (${new Date().toISOString()})\n`);
for (const r of rows) console.log(r.map((c, i) => String(c).padStart(width[i])).join('  '));
console.log(`\nChecked in the last ${hours} h: ${recent[0]} ok, ${recent[1]} rejected`);
