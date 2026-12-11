import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { encodeJson, MIN_GZIP_BYTES } from './compress';

describe('encodeJson', () => {
  const song = { title: 'שיר', lines: Array.from({ length: 60 }, (_, i) => ({ timeMs: i * 1000, text: `שורה ${i} של השיר` })) };

  it('gzips large bodies when the client accepts gzip, losslessly and several times smaller', () => {
    const plain = Buffer.from(JSON.stringify(song));
    const { body, gzip } = encodeJson(song, 'gzip, deflate, br');
    expect(gzip).toBe(true);
    expect(JSON.parse(gunzipSync(body).toString('utf8'))).toEqual(song);
    expect(body.length * 3).toBeLessThan(plain.length);
  });

  it('sends plain JSON without gzip in Accept-Encoding or for small bodies', () => {
    expect(encodeJson(song, undefined).gzip).toBe(false);
    expect(encodeJson(song, 'br').gzip).toBe(false);
    const small = encodeJson({ error: 'not-found' }, 'gzip');
    expect(small.gzip).toBe(false);
    expect(small.body.length).toBeLessThan(MIN_GZIP_BYTES);
    expect(JSON.parse(small.body.toString('utf8'))).toEqual({ error: 'not-found' });
    expect(encodeJson(null, ['gzip']).body.toString()).toBe('null');
  });
});
