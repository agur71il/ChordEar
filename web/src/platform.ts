/** Minimal navigator shape used for platform detection (injectable for tests). */
export interface NavigatorLike {
  userAgent: string
  platform?: string
  maxTouchPoints?: number
  standalone?: boolean
}

/** iPhone / iPod / iPad, including iPadOS 13+ which reports a desktop Mac user agent. */
export function isIos(nav: NavigatorLike | undefined = typeof navigator === 'undefined' ? undefined : navigator) {
  if (!nav) return false
  if (/iPhone|iPad|iPod/i.test(nav.userAgent)) return true
  const mac = /Mac/i.test(nav.platform ?? '') || /Macintosh/i.test(nav.userAgent)
  return mac && (nav.maxTouchPoints ?? 0) > 1
}

/** True when running as an installed PWA (home-screen app). */
export function isStandalone(win: Window | undefined = typeof window === 'undefined' ? undefined : window) {
  if (!win) return false
  if ((win.navigator as NavigatorLike).standalone === true) return true
  return win.matchMedia?.('(display-mode: standalone)').matches ?? false
}
