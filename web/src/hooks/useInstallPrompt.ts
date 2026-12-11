import { useCallback, useEffect, useRef, useState } from 'react'
import { installBrowser, isStandalone, type InstallBrowser } from '../platform'
import { reportInstall, type InstallStage } from '../stats/reports'

/** Chrome's non-standard install prompt event. */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

/** Dismissed install steps stay hidden (the key's name is from when only iOS had them). */
export const INSTALL_HINT_DISMISSED_KEY = 'chordear.iosInstallHintDismissed'
/** Android browsers that offer their own install prompt do so right after loading; the menu steps wait this long. */
export const HINT_DELAY_MS = 4000
/** "offered" and "hint" are reported once per browser session, not on every visit to the home screen. */
const REPORTED_KEY = 'chordear.installReported'

/** Browsers whose menu steps are shown when the browser offers no install prompt. */
const MENU_INSTALL: readonly InstallBrowser[] = ['samsung', 'chrome', 'firefox', 'android']

function loadDismissed(): boolean {
  try {
    return localStorage.getItem(INSTALL_HINT_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

function onceThisSession(stage: InstallStage): boolean {
  try {
    const done = (sessionStorage.getItem(REPORTED_KEY) ?? '').split(',')
    if (done.includes(stage)) return false
    sessionStorage.setItem(REPORTED_KEY, [...done.filter(Boolean), stage].join(','))
  } catch {
    // No session storage: report anyway.
  }
  return true
}

export type Report = (stage: InstallStage, browser: InstallBrowser, error?: string) => void

interface Options {
  uiLang?: string
  /** Where install steps are recorded (default: the recent events and the server's log). */
  report?: Report
  hintDelayMs?: number
}

/**
 * Install support: where the browser offers `beforeinstallprompt` (Chrome, Samsung Internetâ€¦) the app shows its own
 * install button; otherwise â€“ iOS Safari, or an Android browser that didn't offer it (Samsung Internet often doesn't on
 * a first visit) â€“ the steps in that browser's menu. A failed install shows the menu steps too, and each step is
 * reported so a failed install can be seen.
 */
export function useInstallPrompt({ uiLang = 'he', report, hintDelayMs = HINT_DELAY_MS }: Options = {}) {
  const [browser] = useState(() => installBrowser())
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)
  const [installed, setInstalled] = useState(isStandalone)
  const [dismissed, setDismissed] = useState(loadDismissed)
  const [waited, setWaited] = useState(false)
  const [failed, setFailed] = useState(false)
  const reportRef = useRef<Report>(report ?? ((stage, b, error) => reportInstall(stage, b, uiLang, error)))
  useEffect(() => {
    reportRef.current = report ?? ((stage, b, error) => reportInstall(stage, b, uiLang, error))
  }, [report, uiLang])

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferred(e as BeforeInstallPromptEvent)
      if (onceThisSession('offered')) reportRef.current('offered', browser)
    }
    const onInstalled = () => {
      setDeferred(null)
      setInstalled(true)
      reportRef.current('installed', browser)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    const timer = MENU_INSTALL.includes(browser) ? setTimeout(() => setWaited(true), hintDelayMs) : undefined
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
      clearTimeout(timer)
    }
  }, [browser, hintDelayMs])

  const promptInstall = useCallback(async () => {
    if (!deferred) return false
    setDeferred(null) // The event can only be used once.
    reportRef.current('prompted', browser)
    try {
      await deferred.prompt()
      const { outcome } = await deferred.userChoice
      reportRef.current(outcome, browser)
      if (outcome === 'accepted') setInstalled(true)
      return outcome === 'accepted'
    } catch (error) {
      reportRef.current('error', browser, error instanceof Error ? `${error.name}: ${error.message}` : String(error))
      setFailed(true)
      return false
    }
  }, [deferred, browser])

  const dismissHint = useCallback(() => {
    setDismissed(true)
    setFailed(false)
    try {
      localStorage.setItem(INSTALL_HINT_DISMISSED_KEY, '1')
    } catch {
      // Private mode â€“ the steps stay hidden for this session only.
    }
  }, [])

  // The menu steps: after a failed install (always), else on iOS, or on Android when no install prompt came.
  const hint: InstallBrowser | null = installed
    ? null
    : failed
      ? browser
      : dismissed
        ? null
        : browser === 'ios' || (MENU_INSTALL.includes(browser) && waited && !deferred)
          ? browser
          : null

  useEffect(() => {
    if (hint && hint !== 'ios' && !failed && onceThisSession('hint')) reportRef.current('hint', browser)
  }, [hint, failed, browser])

  return { canInstall: !installed && deferred !== null, promptInstall, hint, failed, dismissHint }
}
