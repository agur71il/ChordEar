import { useCallback, useEffect, useRef, useState } from 'react'
import type { KeyMatchResult } from '@chordear/core'
import type { SongData } from '../api/types'
import { KEY_THRESHOLDS, keyAction } from '../audio/keyDetect'

/** A key detection result for the song shown (from App), new object per run. */
export interface KeyMatchEvent {
  shift: number
  confidence: number
  method: KeyMatchResult['method']
  /** auto = after the song opened from the mic, resync = mic re-sync, manual = the user's "Detect key". */
  source: 'auto' | 'resync' | 'manual'
}

export type KeyNoticeKind = 'applied' | 'suggest' | 'same' | 'unsure'

export interface KeyNotice {
  kind: KeyNoticeKind
  /** Semitones moved (applied) or proposed (suggest). */
  delta: number
  /** Transpose before the change (for Undo / Apply). */
  previous: number
}

export type KeyOutcome = KeyNoticeKind | 'undone' | 'accepted'

const NOTICE_MS = { applied: 10_000, suggest: 12_000, same: 4_000, unsure: 5_000 }

/**
 * Transpose/capo state of the song screen. A sheet written for a capo starts with that capo and the same transpose, so
 * the shapes stay as written and the key shows how it sounds. Key detections apply (high confidence) or suggest
 * (medium) a transpose, unless the user already changed the key by hand; "Detect key" (manual) always acts.
 */
export function useSongKey(song: SongData, keyMatch: KeyMatchEvent | undefined, onOutcome?: (outcome: KeyOutcome) => void) {
  const sheetCapo = song.capo ?? 0
  const [transpose, setTranspose] = useState(sheetCapo)
  const [capo, setCapo] = useState(sheetCapo)
  const [userKey, setUserKey] = useState(false)
  const [notice, setNotice] = useState<KeyNotice | null>(null)
  const [seenCapo, setSeenCapo] = useState(sheetCapo)
  const [seenMatch, setSeenMatch] = useState(keyMatch)

  // Another chord sheet (source switch) with a different capo.
  if (sheetCapo !== seenCapo) {
    setSeenCapo(sheetCapo)
    if (!userKey) {
      setCapo(sheetCapo)
      setTranspose(sheetCapo)
      setNotice(null)
    }
  }

  if (keyMatch !== seenMatch) {
    setSeenMatch(keyMatch)
    if (keyMatch) {
      const { delta, action } = keyAction({ bestShift: keyMatch.shift, ...keyMatch }, transpose)
      const apply = () => {
        setTranspose(transpose + delta)
        setNotice({ kind: 'applied', delta, previous: transpose })
      }
      if (keyMatch.source === 'manual') {
        setUserKey(true)
        if (action !== 'none') apply()
        else if (delta === 0 && keyMatch.confidence >= KEY_THRESHOLDS[keyMatch.method].suggest)
          setNotice({ kind: 'same', delta: 0, previous: transpose })
        else setNotice({ kind: 'unsure', delta: 0, previous: transpose })
      } else if (!userKey) {
        if (action === 'apply') apply()
        else if (action === 'suggest') setNotice({ kind: 'suggest', delta, previous: transpose })
      }
    }
  }

  // Latest callback without re-running the notice effect (App passes a new function on every render).
  const outcomeRef = useRef(onOutcome)
  useEffect(() => {
    outcomeRef.current = onOutcome
  })

  useEffect(() => {
    if (!notice) return
    outcomeRef.current?.(notice.kind)
    const id = setTimeout(() => setNotice(null), NOTICE_MS[notice.kind])
    return () => clearTimeout(id)
  }, [notice])

  const changeTranspose = useCallback((by: number) => {
    setTranspose((v) => v + by)
    setUserKey(true)
    setNotice(null)
  }, [])

  const undo = useCallback(() => {
    if (!notice) return
    setTranspose(notice.previous)
    setUserKey(true)
    setNotice(null)
    outcomeRef.current?.('undone')
  }, [notice])

  const accept = useCallback(() => {
    if (!notice) return
    setTranspose(notice.previous + notice.delta)
    setUserKey(true)
    setNotice(null)
    outcomeRef.current?.('accepted')
  }, [notice])

  const dismiss = useCallback(() => setNotice(null), [])

  return { transpose, capo, setCapo, changeTranspose, notice, undo, accept, dismiss }
}
