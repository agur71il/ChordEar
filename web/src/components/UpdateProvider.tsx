import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { AppUpdateContext, reloadPage, type AppUpdate, type UpdateCheckResult } from '../appUpdate'

export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000
/** If the new service worker doesn't take control in time (seen on iOS), reload anyway. */
const RELOAD_FALLBACK_MS = 3_000
const INSTALL_TIMEOUT_MS = 30_000

function waitUntilInstalled(sw: ServiceWorker): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      if (sw.state === 'installing') return
      sw.removeEventListener('statechange', done)
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      sw.removeEventListener('statechange', done)
      resolve()
    }, INSTALL_TIMEOUT_MS)
    sw.addEventListener('statechange', done)
    done()
  })
}

const quietUpdate = (r: ServiceWorkerRegistration) => {
  if (navigator.onLine === false) return
  r.update().catch(() => {})
}

interface Props {
  children: ReactNode
  reload?: () => void
}

/**
 * Registers the service worker in "prompt" mode: a new version waits until the user taps Update.
 * Checks for new versions on start, every hour and whenever the app comes back to the foreground.
 */
export function UpdateProvider({ children, reload = reloadPage }: Props) {
  const registration = useRef<ServiceWorkerRegistration | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, r) {
      if (!r) return
      registration.current = r
      quietUpdate(r)
    },
    onNeedRefresh() {
      setDismissed(false)
    },
  })

  useEffect(() => {
    const checkNow = () => {
      if (registration.current) quietUpdate(registration.current)
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') checkNow()
    }
    const interval = setInterval(checkNow, UPDATE_CHECK_INTERVAL_MS)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const update = useCallback(() => {
    let reloaded = false
    const reloadOnce = () => {
      if (reloaded) return
      reloaded = true
      reload()
    }
    navigator.serviceWorker?.addEventListener('controllerchange', reloadOnce)
    void updateServiceWorker(true).finally(() => setTimeout(reloadOnce, RELOAD_FALLBACK_MS))
  }, [updateServiceWorker, reload])

  const check = useCallback(async (): Promise<UpdateCheckResult> => {
    const showBanner = () => {
      setNeedRefresh(true)
      setDismissed(false)
      return 'update-available' as const
    }
    if (needRefresh) return showBanner()
    const r =
      registration.current ?? (await navigator.serviceWorker?.getRegistration?.().catch(() => undefined)) ?? null
    if (!r) {
      reload()
      return 'reloading'
    }
    try {
      await r.update()
    } catch {
      return 'error'
    }
    if (r.installing) await waitUntilInstalled(r.installing)
    return r.waiting ? showBanner() : 'up-to-date'
  }, [needRefresh, setNeedRefresh, reload])

  const value = useMemo<AppUpdate>(
    () => ({ needRefresh: needRefresh && !dismissed, update, dismiss: () => setDismissed(true), check }),
    [needRefresh, dismissed, update, check],
  )

  return <AppUpdateContext.Provider value={value}>{children}</AppUpdateContext.Provider>
}
