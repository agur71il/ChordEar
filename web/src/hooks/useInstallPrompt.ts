import { useCallback, useEffect, useState } from 'react'
import { isIos, isStandalone } from '../platform'

/** Chrome's non-standard install prompt event. */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>
}

export const IOS_HINT_DISMISSED_KEY = 'chordear.iosInstallHintDismissed'

function loadDismissed(): boolean {
  try {
    return localStorage.getItem(IOS_HINT_DISMISSED_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * Install support: on Chrome/Android captures `beforeinstallprompt` so the app can offer its own
 * install button; on iOS Safari (no such event) exposes a dismissible "Add to Home Screen" hint.
 */
export function useInstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)
  const [installed, setInstalled] = useState(isStandalone)
  const [dismissed, setDismissed] = useState(loadDismissed)
  const [ios] = useState(() => isIos())

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setDeferred(e as BeforeInstallPromptEvent)
    }
    const onInstalled = () => {
      setDeferred(null)
      setInstalled(true)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  const promptInstall = useCallback(async () => {
    if (!deferred) return false
    setDeferred(null) // The event can only be used once.
    try {
      await deferred.prompt()
      const { outcome } = await deferred.userChoice
      if (outcome === 'accepted') setInstalled(true)
      return outcome === 'accepted'
    } catch {
      return false
    }
  }, [deferred])

  const dismissIosHint = useCallback(() => {
    setDismissed(true)
    try {
      localStorage.setItem(IOS_HINT_DISMISSED_KEY, '1')
    } catch {
      // Private mode – the hint stays hidden for this session only.
    }
  }, [])

  return {
    canInstall: !installed && deferred !== null,
    promptInstall,
    showIosHint: ios && !installed && !dismissed,
    dismissIosHint,
  }
}
