import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HINT_DELAY_MS, INSTALL_HINT_DISMISSED_KEY, useInstallPrompt } from './useInstallPrompt'

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const SAMSUNG_UA =
  'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/31.0 Chrome/148.0.0.0 Mobile Safari/537.36'

function fakePromptEvent(outcome: 'accepted' | 'dismissed', fail?: Error) {
  const event = new Event('beforeinstallprompt', { cancelable: true })
  const prompt = vi.fn(async () => {
    if (fail) throw fail
  })
  Object.assign(event, { prompt, userChoice: Promise.resolve({ outcome }) })
  return { event, prompt }
}

beforeEach(() => sessionStorage.clear())
afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('useInstallPrompt', () => {
  it('captures beforeinstallprompt and shows the browser prompt once, reporting each step', async () => {
    const report = vi.fn()
    const { result } = renderHook(() => useInstallPrompt({ report }))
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
    expect(report.mock.calls.map(([stage]) => stage)).toEqual(['offered', 'prompted', 'accepted'])
  })

  it('hides the install button after appinstalled', () => {
    const { result } = renderHook(() => useInstallPrompt({ report: vi.fn() }))
    act(() => void window.dispatchEvent(fakePromptEvent('dismissed').event))
    act(() => void window.dispatchEvent(new Event('appinstalled')))
    expect(result.current.canInstall).toBe(false)
  })

  it('Samsung Internet without an install prompt: shows its menu steps after a moment, and reports it', () => {
    vi.useFakeTimers()
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(SAMSUNG_UA)
    const report = vi.fn()
    const { result } = renderHook(() => useInstallPrompt({ report }))
    expect(result.current.hint).toBeNull()
    act(() => vi.advanceTimersByTime(HINT_DELAY_MS))
    expect(result.current.hint).toBe('samsung')
    expect(report).toHaveBeenCalledWith('hint', 'samsung')
  })

  it('Samsung Internet with an install prompt: the button, no menu steps', () => {
    vi.useFakeTimers()
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(SAMSUNG_UA)
    const { result } = renderHook(() => useInstallPrompt({ report: vi.fn() }))
    act(() => void window.dispatchEvent(fakePromptEvent('accepted').event))
    act(() => vi.advanceTimersByTime(HINT_DELAY_MS))
    expect(result.current.canInstall).toBe(true)
    expect(result.current.hint).toBeNull()
  })

  it('a failed install shows the menu steps (even if dismissed before) and reports the error', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(SAMSUNG_UA)
    localStorage.setItem(INSTALL_HINT_DISMISSED_KEY, '1')
    const report = vi.fn()
    const { result } = renderHook(() => useInstallPrompt({ report }))
    act(() => void window.dispatchEvent(fakePromptEvent('accepted', new DOMException('blocked', 'NotAllowedError')).event))
    await act(async () => void (await result.current.promptInstall()))
    expect(result.current.failed).toBe(true)
    expect(result.current.hint).toBe('samsung')
    expect(report).toHaveBeenCalledWith('error', 'samsung', 'NotAllowedError: blocked')
  })

  it('shows the iOS steps on iOS Safari until dismissed, and remembers dismissal', () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_UA)
    const { result, unmount } = renderHook(() => useInstallPrompt({ report: vi.fn() }))
    expect(result.current.hint).toBe('ios')

    act(() => result.current.dismissHint())
    expect(result.current.hint).toBeNull()
    expect(localStorage.getItem(INSTALL_HINT_DISMISSED_KEY)).toBe('1')
    unmount()

    expect(renderHook(() => useInstallPrompt({ report: vi.fn() })).result.current.hint).toBeNull()
  })

  it('shows no steps when already installed or on a desktop browser', () => {
    vi.useFakeTimers()
    const desktop = renderHook(() => useInstallPrompt({ report: vi.fn() }))
    act(() => vi.advanceTimersByTime(HINT_DELAY_MS))
    expect(desktop.result.current.hint).toBeNull()

    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(IPHONE_UA)
    Object.defineProperty(navigator, 'standalone', { value: true, configurable: true })
    try {
      expect(renderHook(() => useInstallPrompt({ report: vi.fn() })).result.current.hint).toBeNull()
    } finally {
      Reflect.deleteProperty(navigator, 'standalone')
    }
  })
})
