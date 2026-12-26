/**
 * Chord sites the server is not asking right now (marked as blocking it), as the last song response said
 * (`blockedSites`). Kept in localStorage so the chords-source menu can show them for saved songs too.
 */
const KEY = 'chordear.blockedSites'
/** An older answer may be out of date (a mark is re-checked after 10 minutes, 12, 24 and 48 hours). */
export const BLOCKED_SITES_TTL_MS = 12 * 3600_000

export function saveBlockedSites(ids: unknown, now = Date.now()): void {
  const list = Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string' && id.length <= 40).slice(0, 20) : []
  try {
    localStorage.setItem(KEY, JSON.stringify({ at: now, ids: list }))
  } catch {
    // No storage: the menu just shows no marks.
  }
}

export function blockedSites(now = Date.now()): Set<string> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { at?: unknown; ids?: unknown } | null
    if (!saved || typeof saved.at !== 'number' || now - saved.at > BLOCKED_SITES_TTL_MS || !Array.isArray(saved.ids)) return new Set()
    return new Set(saved.ids.filter((id): id is string => typeof id === 'string'))
  } catch {
    return new Set()
  }
}
