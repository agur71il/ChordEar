import { useEffect } from 'react'

/** Keeps the screen awake while mounted (Screen Wake Lock API). No-op where unsupported. */
export function useWakeLock(enabled = true) {
  useEffect(() => {
    if (!enabled || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return

    let sentinel: WakeLockSentinel | null = null
    let pending = false
    let disposed = false

    const acquire = async () => {
      if (disposed || pending || document.visibilityState !== 'visible') return
      if (sentinel && !sentinel.released) return
      pending = true
      try {
        const lock = await navigator.wakeLock.request('screen')
        if (disposed) void lock.release().catch(() => {})
        else sentinel = lock
      } catch {
        // Denied (e.g. battery saver) – the app keeps working without it.
      } finally {
        pending = false
      }
    }

    // The browser releases the lock whenever the page is hidden, so re-acquire on return.
    const onVisibilityChange = () => void acquire()

    void acquire()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVisibilityChange)
      void sentinel?.release().catch(() => {})
      sentinel = null
    }
  }, [enabled])
}
