import { gzipSync } from 'node:zlib';

/** Smaller bodies aren't worth compressing. */
export const MIN_GZIP_BYTES = 1024;

/**
 * The JSON body to send, gzipped when the client accepts it: a song (lyrics + chords as JSON) shrinks ~4–5 times, and
 * the function's outbound traffic from me-west1 has no free tier.
 */
export function encodeJson(json: unknown, acceptEncoding: string | string[] | undefined): { body: Buffer; gzip: boolean } {
  const text = Buffer.from(JSON.stringify(json ?? null), 'utf8');
  const accepts = /\bgzip\b/i.test(Array.isArray(acceptEncoding) ? acceptEncoding.join(',') : (acceptEncoding ?? ''));
  if (!accepts || text.length < MIN_GZIP_BYTES) return { body: text, gzip: false };
  return { body: gzipSync(text), gzip: true };
}
