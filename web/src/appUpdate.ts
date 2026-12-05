import { createContext, useContext } from 'react'

/** Result of a manual "Check for updates". */
export type UpdateCheckResult = 'update-available' | 'up-to-date' | 'reloading' | 'error'

export interface AppUpdate {
  /** A new version is installed and waiting. */
  needRefresh: boolean
  /** Activates the waiting version and reloads the page. */
  update: () => void
  /** Hides the banner until the next check. */
  dismiss: () => void
  /** Asks the server for a new version now. Without a service worker (dev/unsupported) it hard-reloads. */
  check: () => Promise<UpdateCheckResult>
}

export const reloadPage = () => window.location.reload()

/** Used when no `UpdateProvider` is mounted (tests, or the service worker is unavailable). */
const noServiceWorker: AppUpdate = {
  needRefresh: false,
  update: () => reloadPage(),
  dismiss: () => {},
  check: async () => {
    reloadPage()
    return 'reloading'
  },
}

export const AppUpdateContext = createContext<AppUpdate>(noServiceWorker)

export const useAppUpdate = () => useContext(AppUpdateContext)
