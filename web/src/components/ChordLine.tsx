import { memo } from 'react'
import { displayChord, type Segment } from '@chordear/core'

interface Props {
  segments: Segment[]
  transpose: number
  capo: number
  /** Called with the displayed (transposed/capo) chord name. */
  onChordClick?: (chord: string) => void
}

/** One lyric line with chords stacked above the words they belong to. */
export const ChordLine = memo(function ChordLine({ segments, transpose, capo, onChordClick }: Props) {
  return (
    <>
      {segments.map((seg, i) => {
        const chord = seg.chord !== undefined ? displayChord(seg.chord, { transpose, capo }) : undefined
        return (
          <span className="seg" key={i}>
            <span className="chord" aria-hidden={chord === undefined}>
              {chord === undefined ? (
                '\u00a0'
              ) : onChordClick ? (
                <button type="button" className="chord-button" onClick={() => onChordClick(chord)}>
                  <bdi dir="ltr">{chord}</bdi>
                </button>
              ) : (
                <bdi dir="ltr">{chord}</bdi>
              )}
            </span>
            <span className="lyric">{seg.text || '\u00a0'}</span>
          </span>
        )
      })}
    </>
  )
})
