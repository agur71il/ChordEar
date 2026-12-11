import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { centsBetween, detectPitch, IN_TUNE_CENTS, nearestNote, nearestString, STANDARD_TUNING, type GuitarString } from '../audio/pitch'
import { MicOnBanner } from '../components/MicOnBanner'
import { MicError, type LiveInput } from '../hooks/recorder'
import { micErrorMessage } from '../micHelp'

interface Props {
  input: LiveInput
  onClose: () => void
}

/** Readings of the last moment are combined (median) so the needle doesn't jitter; older ones are dropped. */
const SMOOTH_MS = 700
const SMOOTH_COUNT = 7
/** A new reading this far (cents) from the current one is another note: start over instead of averaging. */
const NEW_NOTE_CENTS = 80
/**
 * Readings in a row needed before another note replaces the ringing one. A lone different reading is usually a slip:
 * other strings ring along (playing the high E makes the open low E and A ring), and they sit exactly 2×, 3× or 4×
 * below it, so a note in such a ratio to the ringing one needs more.
 */
const CONFIRM_FRAMES = 2
const CONFIRM_HARMONIC_FRAMES = 6
/** The faded tail of a note (below this share of its loudness) is noisy: ignored. */
const TAIL_LEVEL = 0.15
/** The remembered loudness slowly lets go, so a softer new pluck still counts. */
const PEAK_DECAY = 0.99
/** The needle moves only part of the way to each new reading (≈15 a second), so it glides instead of jumping. */
const GLIDE = 0.3
/** After the string stops ringing, the last reading stays this long. */
const HOLD_MS = 1500
/** A string vibrates on screen while it is heard (and this long after). */
const RINGING_MS = 300
/** In-tune readings in a row needed to turn a string green. */
const STEADY_FRAMES = 3
/**
 * A green string stays green when played again (the pluck's first moment is a bit sharp, small wobbles); only a clear
 * drift – more than DRIFT_CENTS off for about a second – turns it grey.
 */
const DRIFT_CENTS = 15
const DRIFT_FRAMES = 12

interface Reading {
  hz: number
  at: number
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
}

const centsApart = (a: number, b: number) => Math.abs(1200 * Math.log2(a / b))

/** Whether two pitches are 2, 3 or 4 times apart (an octave, a twelfth, two octaves), within 30 cents. */
const harmonicOf = (a: number, b: number) => {
  const ratio = Math.max(a, b) / Math.min(a, b)
  return [2, 3, 4].some((k) => centsApart(ratio, k) < 30)
}

const targetFor = (hz: number, locked: GuitarString | null) =>
  locked ? { string: locked, cents: centsBetween(hz, locked.hz) } : nearestString(hz)

/** Frets of the drawn neck: equal-tempered spacing of the first 8 frets, as % of the board (nut = 0). */
const FRETS = Array.from({ length: 8 }, (_, i) => (100 * (1 - 2 ** (-(i + 1) / 12))) / (1 - 2 ** (-8 / 12)))
/** Inlay dots between frets 2–3, 4–5, 6–7 (the 3rd, 5th and 7th fret). */
const DOTS = [1, 3, 5].map((i) => (FRETS[i]! + FRETS[i + 1]!) / 2)

/** Guitar tuner: the microphone hears one string, the screen shows the note, how far off it is, and the neck. */
export function TunerScreen({ input, onClose }: Props) {
  const { t } = useTranslation()
  const [reading, setReading] = useState<Reading | null>(null)
  const [status, setStatus] = useState<'starting' | 'listening' | { error: MicError['kind'] }>('starting')
  const [locked, setLocked] = useState<GuitarString | null>(null)
  const [ringing, setRinging] = useState(false)
  /** Strings whose last steady reading was in tune (green); others are grey. */
  const [tuned, setTuned] = useState<Record<number, boolean>>({})
  const recent = useRef<Reading[]>([])
  /** The reading the needle shows: it glides towards the smoothed one. */
  const shown = useRef<number | null>(null)
  const lastHeard = useRef(-Infinity)
  /** A different note waiting to be confirmed, and the loudness of the ringing note. */
  const pending = useRef<{ hz: number; frames: number } | null>(null)
  const peak = useRef(0)
  const steady = useRef<{ string: number; inTune: number; drift: number } | null>(null)
  const lockedRef = useRef<GuitarString | null>(null)
  useEffect(() => {
    lockedRef.current = locked
    steady.current = null
  }, [locked])

  useEffect(() => {
    let stop: (() => void) | null = null
    let cancelled = false
    input((samples, sampleRate) => {
      const now = performance.now()
      const pitch = detectPitch(samples, sampleRate)
      recent.current = recent.current.filter((r) => now - r.at < SMOOTH_MS)
      peak.current *= PEAK_DECAY
      const heard = pitch && pitch.clarity > 0.7 && pitch.level >= peak.current * TAIL_LEVEL ? pitch : null
      let accepted = heard
      if (heard && recent.current.length) {
        const current = median(recent.current.map((r) => r.hz))
        if (centsApart(heard.hz, current) > NEW_NOTE_CENTS) {
          const p = pending.current
          pending.current = p && centsApart(heard.hz, p.hz) <= NEW_NOTE_CENTS ? { hz: heard.hz, frames: p.frames + 1 } : { hz: heard.hz, frames: 1 }
          if (pending.current.frames < (harmonicOf(heard.hz, current) ? CONFIRM_HARMONIC_FRAMES : CONFIRM_FRAMES)) accepted = null
          else recent.current = []
        } else pending.current = null
      }
      if (accepted) {
        pending.current = null
        peak.current = recent.current.length ? Math.max(peak.current, accepted.level) : accepted.level
        recent.current = [...recent.current, { hz: accepted.hz, at: now }].slice(-SMOOTH_COUNT)
        const hz = median(recent.current.map((r) => r.hz))
        const before = shown.current
        const glided = before === null || centsApart(hz, before) > NEW_NOTE_CENTS ? hz : before * (hz / before) ** GLIDE
        shown.current = glided
        lastHeard.current = now
        setReading({ hz: glided, at: now })
        setRinging(true)
        // Green after a few in-tune readings; grey again only after a clear, lasting drift.
        const target = targetFor(hz, lockedRef.current)
        const number = target.string.number
        const off = Math.abs(target.cents)
        const s = steady.current?.string === number ? steady.current : { string: number, inTune: 0, drift: 0 }
        steady.current = {
          string: number,
          inTune: off <= IN_TUNE_CENTS ? s.inTune + 1 : 0,
          drift: off > DRIFT_CENTS ? s.drift + 1 : 0,
        }
        if (steady.current.inTune >= STEADY_FRAMES) setTuned((prev) => (prev[number] ? prev : { ...prev, [number]: true }))
        if (steady.current.drift >= DRIFT_FRAMES) setTuned((prev) => (prev[number] ? { ...prev, [number]: false } : prev))
      } else {
        // A reading set aside (another string ringing along) means the played string still rings.
        if (heard) lastHeard.current = now
        if (now - lastHeard.current > RINGING_MS) setRinging(false)
        if (now - lastHeard.current > HOLD_MS) shown.current = null
        setReading((r) => (r && now - r.at > HOLD_MS ? null : r))
      }
    })
      .then((stopInput) => {
        if (cancelled) stopInput()
        else {
          stop = stopInput
          setStatus('listening')
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) setStatus({ error: error instanceof MicError ? error.kind : 'unsupported' })
      })
    return () => {
      cancelled = true
      stop?.()
    }
  }, [input])

  const target = reading ? targetFor(reading.hz, locked) : null
  const note = reading ? nearestNote(reading.hz) : null
  const cents = target ? Math.round(target.cents) : 0
  const inTune = target !== null && Math.abs(cents) <= IN_TUNE_CENTS
  const direction = !target ? 'idle' : inTune ? 'in-tune' : cents > 0 ? 'high' : 'low'
  // Needle: −50..+50 cents across the gauge (further off stays at the edge).
  const needle = Math.max(-50, Math.min(50, cents))
  // Screen readers hear only changes of state (not every cent ~15 times a second).
  const announcement =
    status === 'starting'
      ? t('tunerStarting')
      : !target
        ? t('tunerWaiting')
        : t(inTune ? 'tunerInTune' : cents > 0 ? 'tunerSayHigh' : 'tunerSayLow', {
            string: target.string.number,
            name: target.string.name,
          })

  return (
    <main className="screen tuner" aria-labelledby="tuner-heading">
      <div className="help-header">
        <h2 id="tuner-heading">{t('tuner')}</h2>
        <button type="button" className="popover-close" onClick={onClose} aria-label={t('close')}>
          ✕
        </button>
      </div>

      {typeof status === 'object' ? (
        <p className="message" role="alert">
          {micErrorMessage(status.error, t)}
        </p>
      ) : (
        <>
          {status === 'listening' && <MicOnBanner text={t('micOnTuner')} />}
          <p className="visually-hidden" role="status" aria-live="polite">
            {announcement}
          </p>
          <div className={`tuner-display ${direction}`}>
            <p className="tuner-note" dir="ltr">
              {note ? (
                <>
                  {note.name}
                  <sub>{note.octave}</sub>
                </>
              ) : (
                '–'
              )}
            </p>
            <div className="tuner-gauge" aria-hidden="true">
              <span className="tuner-scale" />
              {[-25, 25].map((c) => (
                <span key={c} className="tuner-tick" style={{ left: `${50 + c}%` }} />
              ))}
              <span className="tuner-center" />
              <span className="tuner-flat">♭</span>
              <span className="tuner-sharp">♯</span>
              <span className="tuner-needle" style={{ insetInlineStart: `${50 + needle}%` }} />
            </div>
            <p className="tuner-hint">
              {status === 'starting'
                ? t('tunerStarting')
                : !target
                  ? t('tunerWaiting')
                  : inTune
                    ? t('tunerInTune', { string: target.string.number, name: target.string.name })
                    : cents > 0
                      ? t('tunerTooHigh', { cents })
                      : t('tunerTooLow', { cents: -cents })}
            </p>
            {reading && (
              <p className="tuner-hz" dir="ltr">
                {reading.hz.toFixed(1)} Hz
              </p>
            )}
          </div>
        </>
      )}

      {/* The neck: high E on top and low E at the bottom (as in tabs); each string is a button that locks it. */}
      <div className="fretboard" role="group" aria-label={t('tunerStrings')} dir="ltr">
        <div className="fretboard-inlay" aria-hidden="true">
          <span className="fret nut" style={{ left: 0 }} />
          {FRETS.map((x) => (
            <span key={x} className="fret" style={{ left: `${x}%` }} />
          ))}
          {DOTS.map((x) => (
            <span key={x} className="fret-dot" style={{ left: `${x}%` }} />
          ))}
        </div>
        {[...STANDARD_TUNING].reverse().map((s) => {
          const active = ringing && target?.string === s
          // A green string stays green while played again; the needle shows any small wobble.
          const state = active ? (inTune || tuned[s.number] ? 'in-tune' : 'off') : tuned[s.number] ? 'tuned' : 'idle'
          return (
            <button
              key={s.number}
              type="button"
              className={`tuner-string ${state}${active ? ' on' : ''}${locked === s ? ' locked' : ''}`}
              aria-pressed={locked === s}
              aria-label={t('tunerString', { number: s.number, name: s.name })}
              onClick={() => setLocked(locked === s ? null : s)}
            >
              <span className="string-label">
                <b>{s.name}</b>
                <small>{s.number}</small>
              </span>
              <svg className="string-line" viewBox="0 0 300 24" preserveAspectRatio="none" aria-hidden="true">
                {active ? (
                  <>
                    <path className="wave" d="M0 12 Q150 -6 300 12" style={{ strokeWidth: 0.9 + s.number * 0.35 }} />
                    <path className="wave wave-2" d="M0 12 Q75 5 150 12 Q225 19 300 12" style={{ strokeWidth: 0.6 + s.number * 0.2 }} />
                  </>
                ) : (
                  <path d="M0 12 L300 12" style={{ strokeWidth: 0.9 + s.number * 0.35 }} />
                )}
              </svg>
              <span className="string-mark" aria-hidden="true">
                {tuned[s.number] && !active ? '✓' : ''}
              </span>
            </button>
          )
        })}
      </div>
      {STANDARD_TUNING.every((s) => tuned[s.number]) && (
        <p className="tuner-all-tuned" role="status">
          {t('tunerAllTuned')}
        </p>
      )}
      <button type="button" className={`chip tuner-auto${locked ? '' : ' on'}`} aria-pressed={!locked} onClick={() => setLocked(null)}>
        {t('tunerAuto')}
      </button>
      <p className="note">{t('tunerIntro')}</p>
    </main>
  )
}
