import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { chordShape } from '../chordShapes'

const FRETS = 5
const LEFT = 22
const TOP = 30
const STRING_GAP = 16
const FRET_GAP = 22
const WIDTH = LEFT * 2 + STRING_GAP * 5
const HEIGHT = TOP + FRET_GAP * FRETS + 10

/** SVG fingering diagram for a guitar chord, or a note when no shape is known. */
export function ChordDiagram({ chord }: { chord: string }) {
  const { t } = useTranslation()
  const shape = chordShape(chord)
  if (!shape) return <p className="no-diagram">{t('noDiagram')}</p>

  const fretted = shape.frets.filter((f) => f > 0)
  const highest = Math.max(0, ...fretted)
  const baseFret = highest <= FRETS ? 1 : (shape.barre ?? Math.min(...fretted))
  const x = (string: number) => LEFT + string * STRING_GAP
  const y = (fret: number) => TOP + (fret - baseFret) * FRET_GAP + FRET_GAP / 2
  const barreStart = shape.barre ? shape.frets.findIndex((f) => f === shape.barre) : -1

  return (
    <svg
      className="chord-diagram"
      role="img"
      aria-label={t('chordDiagram', { name: chord })}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      width={WIDTH * 1.25}
      height={HEIGHT * 1.25}
    >
      {baseFret === 1 ? (
        <rect x={x(0)} y={TOP - 3} width={x(5) - x(0)} height={4} fill="currentColor" />
      ) : (
        <text x={x(5) + 6} y={TOP + FRET_GAP / 2 + 4} fontSize={10} fill="currentColor" className="base-fret">
          {t('fret', { n: baseFret })}
        </text>
      )}
      {Array.from({ length: FRETS + 1 }, (_, i) => (
        <line key={`f${i}`} x1={x(0)} x2={x(5)} y1={TOP + i * FRET_GAP} y2={TOP + i * FRET_GAP} stroke="currentColor" />
      ))}
      {shape.frets.map((_, s) => (
        <line key={`s${s}`} x1={x(s)} x2={x(s)} y1={TOP} y2={TOP + FRETS * FRET_GAP} stroke="currentColor" />
      ))}
      {shape.frets.map((f, s) =>
        f <= 0 ? (
          <text key={`m${s}`} x={x(s)} y={TOP - 9} fontSize={11} textAnchor="middle" fill="currentColor">
            {f === 0 ? 'o' : '×'}
          </text>
        ) : null,
      )}
      {shape.barre && barreStart >= 0 && (
        <rect
          className="barre"
          x={x(barreStart) - 6}
          y={y(shape.barre) - 6}
          width={x(5) - x(barreStart) + 12}
          height={12}
          rx={6}
          fill="var(--chord, currentColor)"
        />
      )}
      {shape.frets.map((f, s) =>
        f > 0 && f !== shape.barre ? (
          <circle key={`d${s}`} className="dot" cx={x(s)} cy={y(f)} r={6} fill="var(--chord, currentColor)" />
        ) : null,
      )}
    </svg>
  )
}

interface DialogProps {
  chord: string
  onClose: () => void
}

/** Small modal showing the diagram of a tapped chord. Closes on Escape or backdrop click. */
export function ChordDialog({ chord, onClose }: DialogProps) {
  const { t } = useTranslation()
  const closeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="backdrop" onClick={onClose}>
      <div
        className="chord-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t('chordDiagram', { name: chord })}
        onClick={(e) => e.stopPropagation()}
      >
        <h2>
          <bdi dir="ltr">{chord}</bdi>
        </h2>
        <ChordDiagram chord={chord} />
        <button type="button" ref={closeRef} onClick={onClose}>
          {t('close')}
        </button>
      </div>
    </div>
  )
}
