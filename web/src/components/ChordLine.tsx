import { memo } from 'react'
import { displayChord, type Segment } from '@chordear/core'

interface Props {
  segments: Segment[]
  transpose: number
  capo: number
}

/** One lyric line with chords stacked above the words they belong to. */
export const ChordLine = memo(function ChordLine({ segments, transpose, capo }: Props) {
  return (
    <>
      {segments.map((seg, i) => (
        <span className="seg" key={i}>
          <span className="chord" aria-hidden={seg.chord === undefined}>
            {seg.chord !== undefined ? <bdi dir="ltr">{displayChord(seg.chord, { transpose, capo })}</bdi> : '\u00a0'}
          </span>
          <span className="lyric">{seg.text || '\u00a0'}</span>
        </span>
      ))}
    </>
  )
})
