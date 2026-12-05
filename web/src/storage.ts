/** Whether the browser promised not to evict this origin's storage (favorites & recent songs). */
export type StorageStatus = 'persistent' | 'best-effort' | 'unknown'

const CHANGE_EVENT = 'chordear:storage-persist'
let requested: Promise<boolean> | null = null

export async function getStorageStatus(): Promise<StorageStatus> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persisted) return 'unknown'
    return (await navigator.storage.persisted()) ? 'persistent' : 'best-effort'
  } catch {
    return 'unknown'
  }
}

/**
 * Asks the browser to keep this origin's storage (e.g. not to evict it under storage pressure or after
 * Safari's 7-day inactivity rule). Requested at most once per page load.
 */
export function requestPersistentStorage(): Promise<boolean> {
  requested ??= (async () => {
    try {
      if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false
      if (await navigator.storage.persisted?.()) return true
      return await navigator.storage.persist()
    } catch {
      return false
    } finally {
      window.dispatchEvent(new Event(CHANGE_EVENT))
    }
  })()
  return requested
}

/** Subscribes to changes made by `requestPersistentStorage`. */
export function onStorageStatusChange(listener: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, listener)
  return () => window.removeEventListener(CHANGE_EVENT, listener)
}

/** Test helper: forget the per-page-load request. */
export function resetPersistRequest() {
  requested = null
}
