import { SourceError } from '@chordear/core';
import type { ChordsSourceId } from './types';

/** Hosts each chord site serves sheets from. `fetchByUrl` only ever requests these (SSRF protection). */
export const CHORDS_HOSTS: Record<ChordsSourceId, readonly string[]> = {
  tab4u: ['www.tab4u.com', 'tab4u.com'],
  nagnu: ['www.nagnu.co.il', 'nagnu.co.il'],
  'ultimate-guitar': ['tabs.ultimate-guitar.com', 'www.ultimate-guitar.com', 'ultimate-guitar.com'],
  'e-chords': ['www.e-chords.com', 'e-chords.com'],
  tavimlekulam: ['tavimlekulam.co.il', 'www.tavimlekulam.co.il'],
  unichord: ['unichord.co.il', 'www.unichord.co.il'],
  tabs4acoustic: ['www.tabs4acoustic.com', 'tabs4acoustic.com'],
};

const MAX_URL_LENGTH = 1000;
export const MAX_CHORDS_ID_LENGTH = 2000;

export const isChordsSourceId = (value: unknown): value is ChordsSourceId =>
  typeof value === 'string' && Object.hasOwn(CHORDS_HOSTS, value);

/** True for a plain https URL (no credentials, default port) on one of the source's hosts. */
export function isAllowedChordsUrl(sourceId: ChordsSourceId, url: string): boolean {
  if (url.length > MAX_URL_LENGTH) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'https:' &&
    !parsed.username &&
    !parsed.password &&
    !parsed.port &&
    CHORDS_HOSTS[sourceId].includes(parsed.hostname.toLowerCase())
  );
}

/** Throws (as a format error, so routers don't retry) when `url` is not on the source's hosts. */
export function assertChordsUrl(sourceId: ChordsSourceId, url: string): void {
  if (!isAllowedChordsUrl(sourceId, url)) throw new SourceError('format-changed', `${sourceId}: URL not allowed`);
}

export interface ChordsRef {
  source: ChordsSourceId;
  url: string;
}

/** Opaque candidate id: base64url of `{"source","url"}`. */
export function encodeChordsId(ref: ChordsRef): string {
  return Buffer.from(JSON.stringify({ source: ref.source, url: ref.url }), 'utf8').toString('base64url');
}

/** Decodes and validates a chords id; null when malformed or when the URL is not on the source's hosts. */
export function decodeChordsId(id: unknown): ChordsRef | null {
  if (typeof id !== 'string' || !id || id.length > MAX_CHORDS_ID_LENGTH || !/^[A-Za-z0-9_-]+$/.test(id)) return null;
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(id, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const { source, url } = (value ?? {}) as { source?: unknown; url?: unknown };
  if (!isChordsSourceId(source) || typeof url !== 'string' || !isAllowedChordsUrl(source, url)) return null;
  return { source, url };
}
