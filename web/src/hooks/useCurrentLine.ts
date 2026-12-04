import { useEffect, useState } from 'react'
import { findLineIndex, type SyncClock } from '@chordear/core'

/** Re-renders with the current line index while the clock runs. */
export function useCurrentLine(clock: SyncClock, lines: readonly { timeMs: number }[], intervalMs = 100) {
  const [index, setIndex] = useState(() => findLineIndex(lines, clock.position()))
  const [positionMs, setPositionMs] = useState(() => clock.position())

  useEffect(() => {
    const tick = () => {
      const pos = clock.position()
      setPositionMs(pos)
      setIndex(findLineIndex(lines, pos))
    }
    tick()
    const id = setInterval(tick, intervalMs)
    return () => clearInterval(id)
  }, [clock, lines, intervalMs])

  return { index, positionMs }
}
