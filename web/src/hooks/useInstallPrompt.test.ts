import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { IOS_HINT_DISMISSED_KEY, useInstallPrompt } from './useInstallPrompt'

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'

function fakePromptEvent(outcome: 'accepted' | 'dismissed') {
  const event = new Event('beforeinstallprompt', { cancelable: true })
  const prompt = vi.fn(async () => {})
  Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome }) })
  return { event, prompt }
}

afterEach(() => vi.restoreAllMocks())

describe('useInstallPrompt', () => {
  it('captures beforeinstallprompt and shows the browser prompt once', async () => {
    const { result } = renderHook(() => useInstallPrompt())
    expect(result.current.canInstall).toBe(false)

    const { event, prompt } = fakePromptEvent('accepted')
    act(() => void window.dispatchEvent(event))
    expect(event.defaultPrevented).toBe(true)
    expect(result.current.canInstall).toBe(true)

    let accepted: boolean | undefined
    await act(async () => {
      accepted = await result.current.promptInstall()
    })
    expect(prompt).toHaveBeenCalledOnce()
    expect(accepted).toBe(true)
    expect(result.current.canInstall).toBe(false)
  })

  it('hides the install button after appinstalled', () => {
    const { result } = renderHook(() => useInstallPrompt())
    act(() => void window.dispatchEvent(fakePromptEvent('dismissed').event))
    act(() => void window.dispatchEvent(new Event('appinstalled')))
    expect(result.current.canInstall).toBe(false)
  })

  it('shows the iOS hint on iOS Safari until dismissed, and remembers dismissal', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_UA)
    const { result, unmount } = renderHook(() => useInstallPrompt())
    expect(result.current.showIosHint).toBe(true)

    act(() => result.current.dismissIosHint())
    expect(result.current.showIosHint).toBe(false)
    expect(localStorage.getItem(IOS_HINT_DISMISSED_KEY)).toBe('1')
    unmount()

    expect(renderHook(() => useInstallPrompt()).result.current.showIosHint).toBe(false)
  })

  it('does not show the iOS hint when already installed or not on iOS', () => {
    expect(renderHook(() => useInstallPrompt()).result.current.showIosHint).toBe(false)

    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_UA)
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true })
    try {
      expect(renderHook(() => useInstallPrompt()).result.current.showIosHint).toBe(false)
    } finally {
      Reflect.deleteProperty(navigator, 'standalone')
    }
  })
})
