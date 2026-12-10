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
const SMOOTH_MS = 400
const SMOOTH_COUNT = 5
/** After the string stops ringing, the last reading stays this long. */
const HOLD_MS = 1500
/** A string vibrates on screen while it is heard (and this long after). */
const RINGING_MS = 300
/** Readings in a row needed to call a string tuned (or no longer tuned), so a passing value doesn't flip it. */
const STEADY_FRAMES = 3

interface Reading {
  hz: number
  at: number
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]!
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
  const lastHeard = useRef(-Infinity)
  const steady = useRef<{ string: number; inTune: boolean; frames: number } | null>(null)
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
      if (pitch && pitch.clarity > 0.7) {
        recent.current = [...recent.current, { hz: pitch.hz, at: now }].slice(-SMOOTH_COUNT)
        const hz = median(recent.current.map((r) => r.hz))
        lastHeard.current = now
        setReading({ hz, at: now })
        setRinging(true)
        // A string turns green once it stays in tune for a few readings, and grey again once it stays off.
        const target = targetFor(hz, lockedRef.current)
        const inTune = Math.abs(target.cents) <= IN_TUNE_CENTS
        const s = steady.current
        steady.current =
          s && s.string === target.string.number && s.inTune === inTune
            ? { ...s, frames: s.frames + 1 }
            : { string: target.string.number, inTune, frames: 1 }
        if (steady.current.frames >= STEADY_FRAMES) {
          const number = target.string.number
          setTuned((prev) => (Boolean(prev[number]) === inTune ? prev : { ...prev, [number]: inTune }))
        }
      } else {
        if (now - lastHeard.current > RINGING_MS) setRinging(false)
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
              <span className="tuner-center" />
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
          const state = active ? (inTune ? 'in-tune' : 'off') : tuned[s.number] ? 'tuned' : 'idle'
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
