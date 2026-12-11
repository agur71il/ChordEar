/**
 * Pitch detection for the guitar tuner (YIN, de Cheveigné & Kawahara 2002) and note / string lookup.
 * Pure functions on a frame of samples, so they run the same in tests and in the browser.
 */

export interface Pitch {
  hz: number
  /** 0..1: how periodic the frame is (1 − the YIN dip); low values are noise. */
  clarity: number
  /** Loudness of the frame (RMS), e.g. to ignore a note's faded tail. */
  level: number
}

export interface PitchOptions {
  minHz?: number
  maxHz?: number
  /** YIN absolute threshold: the first dip below it is the period. */
  threshold?: number
  /** Frames quieter than this RMS are silence. */
  minRms?: number
}

/** Guitar range with room for a lowered 6th string (drop D / C) and the 1st string's 12th fret. */
const DEFAULTS: Required<PitchOptions> = { minHz: 60, maxHz: 1000, threshold: 0.15, minRms: 0.01 }
/** The search works on about this rate (high-rate input is averaged down): plenty for ≤ 1 kHz, 4× less work. */
const WORK_RATE = 24_000
/** A shorter period (see detectPitch) wins when its dip is below this and at most this much shallower. */
const SUB_PERIOD_MAX = 0.45
const SUB_PERIOD_MARGIN = 0.3

function decimate(samples: Float32Array, sampleRate: number): { data: Float32Array; rate: number } {
  const factor = Math.max(1, Math.floor(sampleRate / WORK_RATE))
  if (factor === 1) return { data: samples, rate: sampleRate }
  const data = new Float32Array(Math.floor(samples.length / factor))
  for (let i = 0; i < data.length; i++) {
    let sum = 0
    for (let k = 0; k < factor; k++) sum += samples[i * factor + k]!
    data[i] = sum / factor
  }
  return { data, rate: sampleRate / factor }
}

/** The fundamental of a (mono) frame, or null for silence / noise / a frame too short for the lowest note. */
export function detectPitch(samples: Float32Array, sampleRate: number, options: PitchOptions = {}): Pitch | null {
  const { minHz, maxHz, threshold, minRms } = { ...DEFAULTS, ...options }
  let energy = 0
  for (let i = 0; i < samples.length; i++) energy += samples[i]! * samples[i]!
  const level = Math.sqrt(energy / Math.max(1, samples.length))
  if (level < minRms) return null

  const { data, rate } = decimate(samples, sampleRate)
  const maxTau = Math.floor(rate / minHz)
  const minTau = Math.max(2, Math.floor(rate / maxHz))
  const window = data.length - maxTau
  if (window < maxTau) return null

  // Difference function and its cumulative mean normalized form (steps 2 and 3 of YIN).
  const cmnd = new Float32Array(maxTau + 1)
  cmnd[0] = 1
  let running = 0
  for (let tau = 1; tau <= maxTau; tau++) {
    let d = 0
    for (let j = 0; j < window; j++) {
      const diff = data[j]! - data[j + tau]!
      d += diff * diff
    }
    running += d
    cmnd[tau] = running > 0 ? (d * tau) / running : 1
  }

  // Step 4: the first dip below the threshold (the period, not a multiple of it); else the deepest dip.
  let tau = -1
  for (let t = minTau; t <= maxTau; t++) {
    if (cmnd[t]! < threshold) {
      while (t + 1 <= maxTau && cmnd[t + 1]! < cmnd[t]!) t++
      tau = t
      break
    }
  }
  if (tau < 0) {
    let best = minTau
    for (let t = minTau + 1; t <= maxTau; t++) if (cmnd[t]! < cmnd[best]!) best = t
    // Not clearly periodic: noise, a chord, or several strings at once.
    if (cmnd[best]! > 0.35) return null
    tau = best
  }

  // A multiple of the period also matches (2×, 3×, 4×: an octave, a twelfth, two octaves lower), and other strings
  // ringing along with the played one (the open low E and A resonate with the high E) can make the multiple match
  // better. Take the shortest period that matches nearly as well.
  for (const k of [4, 3, 2]) {
    const center = Math.round(tau / k)
    if (center - 2 < minTau) continue
    let sub = center - 2
    for (let t = center - 1; t <= center + 2; t++) if (cmnd[t]! < cmnd[sub]!) sub = t
    if (cmnd[sub]! < SUB_PERIOD_MAX && cmnd[sub]! < cmnd[tau]! + SUB_PERIOD_MARGIN) {
      tau = sub
      break
    }
  }

  // Step 5: parabolic interpolation around the dip for sub-sample precision.
  let exact = tau
  if (tau > 1 && tau < maxTau) {
    const [a, b, c] = [cmnd[tau - 1]!, cmnd[tau]!, cmnd[tau + 1]!]
    const denom = a - 2 * b + c
    if (denom !== 0) exact = tau + (a - c) / (2 * denom)
  }
  const hz = rate / exact
  if (hz < minHz || hz > maxHz) return null
  return { hz, clarity: Math.max(0, Math.min(1, 1 - cmnd[tau]!)), level }
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const

export interface Note {
  name: (typeof NOTE_NAMES)[number]
  octave: number
  /** MIDI number of the nearest note (A4 = 69). */
  midi: number
  /** How far the pitch is from that note: −50..+50 cents (100 cents = a semitone). */
  cents: number
}

export const centsBetween = (hz: number, targetHz: number) => 1200 * Math.log2(hz / targetHz)

/** The nearest equal-tempered note to `hz` (A4 = `a4`). */
export function nearestNote(hz: number, a4 = 440): Note {
  const exact = 69 + 12 * Math.log2(hz / a4)
  const midi = Math.round(exact)
  return {
    name: NOTE_NAMES[((midi % 12) + 12) % 12]!,
    octave: Math.floor(midi / 12) - 1,
    midi,
    cents: (exact - midi) * 100,
  }
}

export interface GuitarString {
  /** 6 = the low E … 1 = the high E. */
  number: number
  name: string
  hz: number
}

/** Standard tuning, low to high: E2 A2 D3 G3 B3 E4. */
export const STANDARD_TUNING: readonly GuitarString[] = [
  { number: 6, name: 'E', hz: 82.41 },
  { number: 5, name: 'A', hz: 110 },
  { number: 4, name: 'D', hz: 146.83 },
  { number: 3, name: 'G', hz: 196 },
  { number: 2, name: 'B', hz: 246.94 },
  { number: 1, name: 'E', hz: 329.63 },
]

/** The string `hz` is closest to (in cents), with how far off it is. */
export function nearestString(hz: number, tuning: readonly GuitarString[] = STANDARD_TUNING): { string: GuitarString; cents: number } {
  let best = tuning[0]!
  for (const s of tuning) if (Math.abs(centsBetween(hz, s.hz)) < Math.abs(centsBetween(hz, best.hz))) best = s
  return { string: best, cents: centsBetween(hz, best.hz) }
}

/** Within this many cents a string counts as in tune (what most tuners use). */
export const IN_TUNE_CENTS = 5
