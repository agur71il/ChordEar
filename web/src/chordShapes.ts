import { parseChord } from '@chordear/core'

/**
 * A guitar fingering, strings low E → high e.
 * `frets[i]`: -1 = muted, 0 = open, n = fret number (absolute).
 */
export interface ChordShape {
  frets: readonly number[]
  /** Fret of a full/partial barre, if the shape uses one. */
  barre?: number
}

export type Quality = '' | 'm' | '7' | 'm7' | 'maj7' | 'sus2' | 'sus4'

const PITCH: Record<string, number> = {
  C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4, F: 5, 'E#': 5,
  'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11, Cb: 11,
}

const QUALITY: Record<string, Quality> = {
  '': '', maj: '', M: '',
  m: 'm', min: 'm', '-': 'm',
  '7': '7',
  m7: 'm7', min7: 'm7', '-7': 'm7',
  maj7: 'maj7', M7: 'maj7',
  sus2: 'sus2',
  sus: 'sus4', sus4: 'sus4',
}

const X = -1

// Standard open-position shapes, keyed by `${pitchClass}:${quality}`.
const OPEN: Record<string, number[]> = {
  '0:': [X, 3, 2, 0, 1, 0],
  '0:7': [X, 3, 2, 3, 1, 0],
  '0:maj7': [X, 3, 2, 0, 0, 0],
  '0:sus2': [X, 3, 0, 0, 3, 3],
  '0:sus4': [X, 3, 3, 0, 1, 1],
  '2:': [X, X, 0, 2, 3, 2],
  '2:m': [X, X, 0, 2, 3, 1],
  '2:7': [X, X, 0, 2, 1, 2],
  '2:m7': [X, X, 0, 2, 1, 1],
  '2:maj7': [X, X, 0, 2, 2, 2],
  '2:sus2': [X, X, 0, 2, 3, 0],
  '2:sus4': [X, X, 0, 2, 3, 3],
  '4:': [0, 2, 2, 1, 0, 0],
  '4:m': [0, 2, 2, 0, 0, 0],
  '4:7': [0, 2, 0, 1, 0, 0],
  '4:m7': [0, 2, 0, 0, 0, 0],
  '4:maj7': [0, 2, 1, 1, 0, 0],
  '4:sus4': [0, 2, 2, 2, 0, 0],
  '5:maj7': [X, X, 3, 2, 1, 0],
  '7:': [3, 2, 0, 0, 0, 3],
  '7:7': [3, 2, 0, 0, 0, 1],
  '7:maj7': [3, 2, 0, 0, 0, 2],
  '7:sus2': [3, 0, 0, 2, 3, 3],
  '7:sus4': [3, 3, 0, 0, 1, 3],
  '9:': [X, 0, 2, 2, 2, 0],
  '9:m': [X, 0, 2, 2, 1, 0],
  '9:7': [X, 0, 2, 0, 2, 0],
  '9:m7': [X, 0, 2, 0, 1, 0],
  '9:maj7': [X, 0, 2, 1, 2, 0],
  '9:sus2': [X, 0, 2, 2, 0, 0],
  '9:sus4': [X, 0, 2, 2, 3, 0],
  '11:7': [X, 2, 1, 2, 0, 2],
}

// Movable barre shapes, as offsets from the barre fret.
const E_FORM: Record<Quality, number[]> = {
  '': [0, 2, 2, 1, 0, 0],
  m: [0, 2, 2, 0, 0, 0],
  '7': [0, 2, 0, 1, 0, 0],
  m7: [0, 2, 0, 0, 0, 0],
  maj7: [0, X, 1, 1, 0, X],
  sus2: [0, 2, 4, 4, 0, 0],
  sus4: [0, 2, 2, 2, 0, 0],
}

const A_FORM: Record<Quality, number[]> = {
  '': [X, 0, 2, 2, 2, 0],
  m: [X, 0, 2, 2, 1, 0],
  '7': [X, 0, 2, 0, 2, 0],
  m7: [X, 0, 2, 0, 1, 0],
  maj7: [X, 0, 2, 1, 2, 0],
  sus2: [X, 0, 2, 2, 0, 0],
  sus4: [X, 0, 2, 2, 3, 0],
}

const E_PITCH = 4
const A_PITCH = 9

function barreShape(form: number[], fret: number): ChordShape {
  return { frets: form.map((f) => (f === X ? X : f + fret)), ...(fret > 0 ? { barre: fret } : {}) }
}

/** Parses a chord name into root pitch class + supported quality, or null. */
export function chordKey(name: string): { pitch: number; quality: Quality } | null {
  const chord = parseChord(name)
  if (!chord) return null
  const pitch = PITCH[chord.root]
  const quality = QUALITY[chord.suffix]
  if (pitch === undefined || quality === undefined) return null
  return { pitch, quality }
}

/**
 * Guitar fingering for a chord name. Enharmonic roots share shapes and slash
 * chords use their base chord. Returns null for unsupported chords.
 */
export function chordShape(name: string): ChordShape | null {
  const key = chordKey(name)
  if (!key) return null
  const open = OPEN[`${key.pitch}:${key.quality}`]
  if (open) return { frets: open }

  const eFret = (key.pitch - E_PITCH + 12) % 12
  const aFret = (key.pitch - A_PITCH + 12) % 12
  // Prefer the lower position; the A-form avoids the awkward E-form sus2 stretch.
  const useA = aFret < eFret || (key.quality === 'sus2' && aFret <= eFret + 2 && aFret > 0)
  return useA ? barreShape(A_FORM[key.quality], aFret) : barreShape(E_FORM[key.quality], eFret)
}
