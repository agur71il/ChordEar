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

/** Where the app is installed from, for install help: each browser has its own menu path. */
export type InstallBrowser = 'ios' | 'samsung' | 'chrome' | 'firefox' | 'android' | 'desktop'

export function installBrowser(nav: NavigatorLike | undefined = typeof navigator === 'undefined' ? undefined : navigator): InstallBrowser {
  if (!nav) return 'desktop'
  if (isIos(nav)) return 'ios'
  const ua = nav.userAgent
  if (!/Android/i.test(ua)) return 'desktop'
  if (/SamsungBrowser/i.test(ua)) return 'samsung'
  if (/Firefox/i.test(ua)) return 'firefox'
  // Chrome itself, not another Chromium browser (Edge, Opera, Yandex, Xiaomi, in-app web views) with other menus.
  if (/Chrome\//.test(ua) && !/EdgA|OPR|YaBrowser|MiuiBrowser|; wv\)/.test(ua)) return 'chrome'
  return 'android'
}
