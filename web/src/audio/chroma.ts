import type { ChromaFrame } from '@chordear/core'

export const CHROMA_WINDOW = 4096
/** 100 ms at 16 kHz. */
export const CHROMA_HOP = 1600
const MIN_HZ = 55
const MAX_HZ = 2000
/** Frames quieter than this RMS are skipped (silence / room noise). */
const SILENT_FRAME_RMS = 0.003

export interface Pcm {
  samples: Float32Array
  rate: number
}

/** Samples of a 16-bit PCM WAV (what the recorder produces; channels are mixed down); null for anything else. */
export function decodeWav(buffer: ArrayBuffer): Pcm | null {
  const view = new DataView(buffer)
  const ascii = (o: number) => String.fromCharCode(...new Uint8Array(buffer, o, 4))
  if (buffer.byteLength < 44 || ascii(0) !== 'RIFF' || ascii(8) !== 'WAVE') return null
  let rate = 0
  let channels = 1
  let bits = 0
  for (let o = 12; o + 8 <= buffer.byteLength; ) {
    const id = ascii(o)
    const size = view.getUint32(o + 4, true)
    if (id === 'fmt ') {
      if (view.getUint16(o + 8, true) !== 1) return null
      channels = view.getUint16(o + 10, true) || 1
      rate = view.getUint32(o + 12, true)
      bits = view.getUint16(o + 22, true)
    } else if (id === 'data') {
      if (bits !== 16 || !rate) return null
      const end = Math.min(buffer.byteLength, o + 8 + size)
      const frames = Math.floor((end - o - 8) / 2 / channels)
      const samples = new Float32Array(frames)
      for (let i = 0; i < frames; i++) {
        let sum = 0
        for (let c = 0; c < channels; c++) sum += view.getInt16(o + 8 + (i * channels + c) * 2, true)
        samples[i] = sum / channels / 32768
      }
      return { samples, rate }
    }
    o += 8 + size + (size % 2)
  }
  return null
}

/** In-place iterative radix-2 FFT; `re.length` must be a power of two. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j]!, re[i]!]
      ;[im[i], im[j]] = [im[j]!, im[i]!]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len
    const wr = Math.cos(angle)
    const wi = Math.sin(angle)
    for (let start = 0; start < n; start += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = start + k
        const b = a + len / 2
        const tr = re[b]! * cr - im[b]! * ci
        const ti = re[b]! * ci + im[b]! * cr
        re[b] = re[a]! - tr
        im[b] = im[a]! - ti
        re[a]! += tr
        im[a]! += ti
        const next = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = next
      }
    }
  }
}

interface BinMap {
  bins: Int32Array
  pitchClass: Int32Array
  weight: Float64Array
}

const binMaps = new Map<number, BinMap>()

/**
 * FFT bins between 55 Hz and 2 kHz → pitch class. Each bin is weighted by how close it is to its semitone's centre
 * (cos²), and every semitone's weights sum to 1, so low notes (few, wide bins per semitone) count as much as high ones
 * (many bins per semitone): the log-frequency view of a linear spectrum.
 */
function binMap(rate: number): BinMap {
  const cached = binMaps.get(rate)
  if (cached) return cached
  const bins: number[] = []
  const notes: number[] = []
  const weights: number[] = []
  const noteSums = new Map<number, number>()
  for (let k = 1; k < CHROMA_WINDOW / 2; k++) {
    const hz = (k * rate) / CHROMA_WINDOW
    if (hz < MIN_HZ || hz > MAX_HZ) continue
    const midi = 69 + 12 * Math.log2(hz / 440)
    const note = Math.round(midi)
    const w = Math.cos(Math.PI * (midi - note)) ** 2
    bins.push(k)
    notes.push(note)
    weights.push(w)
    noteSums.set(note, (noteSums.get(note) ?? 0) + w)
  }
  const map: BinMap = {
    bins: Int32Array.from(bins),
    pitchClass: Int32Array.from(notes, (n) => ((n % 12) + 12) % 12),
    weight: Float64Array.from(weights, (w, i) => w / noteSums.get(notes[i]!)!),
  }
  binMaps.set(rate, map)
  return map
}

let hann: Float64Array | null = null

/**
 * Chroma (12 pitch-class energies, C = 0) every 100 ms: Hann window 4096, FFT magnitude mapped to pitch classes,
 * normalized to sum 1. `startMs` is the song position of the first sample; silent frames are left out.
 */
export function computeChroma({ samples, rate }: Pcm, startMs = 0): ChromaFrame[] {
  if (!hann) hann = Float64Array.from({ length: CHROMA_WINDOW }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (CHROMA_WINDOW - 1)))
  const hop = Math.round((CHROMA_HOP * rate) / 16_000)
  const map = binMap(rate)
  const re = new Float64Array(CHROMA_WINDOW)
  const im = new Float64Array(CHROMA_WINDOW)
  const frames: ChromaFrame[] = []
  for (let start = 0; start + CHROMA_WINDOW <= samples.length; start += hop) {
    let energy = 0
    for (let i = 0; i < CHROMA_WINDOW; i++) {
      const x = samples[start + i]!
      energy += x * x
      re[i] = x * hann[i]!
      im[i] = 0
    }
    const rms = Math.sqrt(energy / CHROMA_WINDOW)
    if (rms < SILENT_FRAME_RMS) continue
    fft(re, im)
    const chroma = new Array<number>(12).fill(0)
    for (let j = 0; j < map.bins.length; j++) {
      const k = map.bins[j]!
      chroma[map.pitchClass[j]!]! += map.weight[j]! * Math.hypot(re[k]!, im[k]!)
    }
    const sum = chroma.reduce((a, b) => a + b, 0)
    if (!(sum > 0)) continue
    frames.push({
      timeMs: startMs + ((start + CHROMA_WINDOW / 2) / rate) * 1000,
      chroma: chroma.map((v) => v / sum),
      weight: rms,
    })
  }
  return frames
}
