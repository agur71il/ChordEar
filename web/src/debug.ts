import { useEffect, useState } from 'react'

export interface DebugEntry {
  at: Date
  url: string
  seconds?: number
  rms?: number
  peak?: number
  result: string
}

const MAX_ENTRIES = 5
let entries: DebugEntry[] = []
const listeners = new Set<() => void>()

/** Debug mode: open the app with `?debug` (remembered on this device; `?debug=0` turns it off). */
export function isDebugEnabled(): boolean {
  try {
    const param = new URLSearchParams(window.location.search).get('debug')
    if (param !== null) localStorage.setItem('chordear.debug', param === '0' ? '0' : '1')
    return localStorage.getItem('chordear.debug') === '1'
  } catch {
    return false
  }
}

export function addDebugEntry(blob: Blob, level: { seconds: number; rms: number; peak: number } | null, result: string) {
  let url: string
  try {
    url = URL.createObjectURL(blob)
  } catch {
    return
  }
  const entry: DebugEntry = { at: new Date(), url, result, ...(level ?? {}) }
  const dropped = entries.slice(MAX_ENTRIES - 1)
  entries = [entry, ...entries.slice(0, MAX_ENTRIES - 1)]
  dropped.forEach((e) => URL.revokeObjectURL(e.url))
  listeners.forEach((l) => l())
}

export function useDebugEntries(): DebugEntry[] {
  const [, setTick] = useState(0)
  useEffect(() => {
    const listener = () => setTick((n) => n + 1)
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }, [])
  return entries
}

export function clearDebugEntries() {
  entries.forEach((e) => URL.revokeObjectURL(e.url))
  entries = []
  listeners.forEach((l) => l())
}
