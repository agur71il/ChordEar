import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, join } from 'node:path';

export const PCM_SAMPLE_RATE = 16_000;

/** Thrown when the clip's container/codec can't be decoded here (e.g. WebM/Opus without ffmpeg). Maps to HTTP 415. */
export class UnsupportedAudioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsupportedAudioError';
  }
}

/** RIFF/WAVE (what the web client sends): fingerprinted directly by shazamio-core. */
export function isWav(audio: Uint8Array): boolean {
  return ascii(audio, 0, 4) === 'RIFF' && ascii(audio, 8, 12) === 'WAVE';
}

/** WebM/Matroska or Ogg/Opus input: the WASM decoder in shazamio-core has no Opus codec, so these need ffmpeg. */
export function needsFfmpeg(audio: Uint8Array, mimeType: string): boolean {
  if (isWav(audio)) return false;
  if (/webm|opus|matroska/i.test(mimeType)) return true;
  const isEbml = audio[0] === 0x1a && audio[1] === 0x45 && audio[2] === 0xdf && audio[3] === 0xa3;
  const isOggOpus = ascii(audio, 0, 4) === 'OggS' && ascii(audio, 28, 36) === 'OpusHead';
  return isEbml || isOggOpus;
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/** `FFMPEG_PATH`, else `ffmpeg` found on PATH, else undefined (the deployed function ships without ffmpeg). */
export function findFfmpeg(env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (env.FFMPEG_PATH) return env.FFMPEG_PATH;
  const names = process.platform === 'win32' ? ['ffmpeg.exe', 'ffmpeg'] : ['ffmpeg'];
  for (const dir of (env.PATH ?? env.Path ?? '').split(delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const candidate = join(dir, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

export interface DecodeOptions {
  ffmpegPath?: string;
  maxSeconds?: number;
  timeoutMs?: number;
}

/** Decodes any container/codec ffmpeg understands to 16 kHz mono float32 PCM, streaming through pipes (no temp files). */
export function decodeWithFfmpeg(audio: Uint8Array, options: DecodeOptions = {}): Promise<Float32Array> {
  const { ffmpegPath = findFfmpeg() ?? 'ffmpeg', maxSeconds = 12, timeoutMs = 15_000 } = options;
  const args = [
    '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-t', String(maxSeconds),
    '-ac', '1', '-ar', String(PCM_SAMPLE_RATE), '-f', 'f32le', 'pipe:1',
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, args, { stdio: ['pipe', 'pipe', 'pipe'], timeout: timeoutMs });
    const chunks: Buffer[] = [];
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.on('error', (cause) => reject(new Error(`ffmpeg failed to start (${ffmpegPath})`, { cause })));
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg exited with ${code}: ${stderr.trim().slice(0, 300)}`));
      const bytes = Buffer.concat(chunks);
      const aligned = new Uint8Array(bytes.length - (bytes.length % 4));
      aligned.set(bytes.subarray(0, aligned.length));
      resolve(new Float32Array(aligned.buffer));
    });
    // ffmpeg may stop reading early (e.g. after -t); ignore the resulting EPIPE.
    child.stdin.on('error', () => {});
    child.stdin.end(audio);
  });
}

/** 16-bit PCM mono WAV. Handy for tests and for clients that decode audio themselves. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return new Uint8Array(buffer);
}
