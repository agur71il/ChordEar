// Firestore access for the tools scripts: project id, an access token and REST reads.
//
// Auth: reuses the Firebase CLI login (`npx firebase-tools login`): the refresh token stored in
// ~/.config/configstore/firebase-tools.json is exchanged for an access token by firebase-tools' own
// lib/auth.js (resolved from node_modules, the global npm root or the npx cache). Alternatively set
// FIRESTORE_ACCESS_TOKEN (e.g. `gcloud auth print-access-token`, or the GitHub Actions auth step).
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function defaultProject() {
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

export async function accessToken() {
  if (process.env.FIRESTORE_ACCESS_TOKEN) return process.env.FIRESTORE_ACCESS_TOKEN;
  const configPath = join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'configstore', 'firebase-tools.json');
  if (!existsSync(configPath)) throw new Error(`Not logged in to the Firebase CLI (${configPath} missing). Run: npx firebase-tools login`);
  const tokensInStore = JSON.parse(readFileSync(configPath, 'utf8')).tokens ?? {};
  const refreshToken = tokensInStore.refresh_token;
  if (!refreshToken) throw new Error('No refresh token in the Firebase CLI config. Run: npx firebase-tools login');
  const require = createRequire(import.meta.url);
  const lib = findFirebaseToolsLib();
  const auth = require(join(lib, 'auth.js'));
  try {
    // Same scopes as the CLI login (asking for others fails with "credentials are no longer valid").
    const tokens = await auth.getAccessToken(refreshToken, tokensInStore.scopes ?? []);
    if (tokens?.access_token) return tokens.access_token;
  } catch (error) {
    // firebase-tools' HTTP client fails behind some proxies (e.g. a sandbox's) with this same misleading message;
    // Node's fetch honors HTTPS_PROXY. Refresh directly with the CLI's own OAuth client.
    const api = require(join(lib, 'api.js'));
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: api.clientId(), client_secret: api.clientSecret() }),
    }).catch(() => null);
    const json = res ? await res.json().catch(() => ({})) : {};
    if (json.access_token) return json.access_token;
    throw error;
  }
  throw new Error('firebase-tools returned no access token. Run: npx firebase-tools login --reauth');
}

// ---------- Firestore REST ----------

export function decodeValue(v) {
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

export const decodeFields = (fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decodeValue(v)]));

export async function readCollection(project, token, collection) {
  const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents/${collection}`;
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
