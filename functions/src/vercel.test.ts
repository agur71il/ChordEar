import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_AUDIO_BYTES } from './handlers';
import handler, { vercelRoute } from './vercel';

let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe('vercelRoute', () => {
  it.each([
    ['/api?route=recognize', 'recognize'],
    ['/api?route=song', 'song'],
    ['/api?route=feedback', 'feedback'],
    ['/api/feedback', 'feedback'],
    ['/api?route=health', 'health'],
    ['/api/song', 'song'],
    ['/recognize', 'recognize'],
    ['/api/song/?x=1', 'song'],
    ['/api?route=search', 'search'],
    ['/api?route=candidates', 'candidates'],
    ['/api?route=video', 'video'],
    ['/api/video', 'video'],
    ['/api', null],
    ['/api?route=evil', null],
  ])('%s -> %s', (url, expected) => {
    expect(vercelRoute(url)).toBe(expected);
  });
});

describe('vercel handler', () => {
  it('answers CORS preflight for the Firebase Hosting origin only', async () => {
    const ok = await fetch(`${base}/api/song`, { method: 'OPTIONS', headers: { Origin: 'https://chordear.web.app' } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://chordear.web.app');
    expect(ok.headers.get('access-control-allow-methods')).toBe('POST');

    const other = await fetch(`${base}/api/song`, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('reports health and 404s unknown paths', async () => {
    expect(await (await fetch(`${base}/api?route=health`)).json()).toEqual({ ok: true, service: 'chordear-api' });
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });

  it('rejects invalid song requests before touching any source', async () => {
    const res = await fetch(`${base}/api?route=song`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://chordear.web.app' },
      body: JSON.stringify({ title: 42 }),
    });
    expect(res.status).toBe(400);
    expect(res.headers.get('access-control-allow-origin')).toBe('https://chordear.web.app');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('rejects oversized audio with 413', async () => {
    const res = await fetch(`${base}/api/recognize`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: new Uint8Array(MAX_AUDIO_BYTES + 2048),
    });
    expect(res.status).toBe(413);
  });

  it('rejects GET on an endpoint', async () => {
    expect((await fetch(`${base}/api/song`)).status).toBe(405);
  });
});
