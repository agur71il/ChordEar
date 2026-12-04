import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { useWakeLock } from './useWakeLock'

class FakeSentinel {
  released = false
  release = vi.fn(async () => {
    this.released = true
  })
}

let sentinels: FakeSentinel[]
let request: ReturnType<typeof vi.fn>
let visibility: DocumentVisibilityState

function setVisibility(state: DocumentVisibilityState) {
  visibility = state
  document.dispatchEvent(new Event('visibilitychange'))
}

describe('useWakeLock', () => {
  beforeEach(() => {
    sentinels = []
    visibility = 'visible'
    request = vi.fn(async () => {
      const s = new FakeSentinel()
      sentinels.push(s)
      return s
    })
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Reflect.deleteProperty(navigator, 'wakeLock')
  })

  it('requests a screen lock on mount and releases it on unmount', async () => {
    const { unmount } = renderHook(() => useWakeLock())
    await waitFor(() => expect(sentinels).toHaveLength(1))
    expect(request).toHaveBeenCalledWith('screen')

    unmount()
    expect(sentinels[0]!.release).toHaveBeenCalled()
  })

  it('re-acquires the lock when the page becomes visible again', async () => {
    renderHook(() => useWakeLock())
    await waitFor(() => expect(sentinels).toHaveLength(1))

    sentinels[0]!.released = true // the browser drops the lock when hidden
    setVisibility('hidden')
    expect(request).toHaveBeenCalledTimes(1)

    setVisibility('visible')
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  })

  it('does not request again while the lock is still held', async () => {
    renderHook(() => useWakeLock())
    await waitFor(() => expect(sentinels).toHaveLength(1))
    setVisibility('visible')
    await Promise.resolve()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('releases a lock granted after unmount', async () => {
    let grant!: (s: FakeSentinel) => void
    request.mockImplementationOnce(() => new Promise<FakeSentinel>((resolve) => (grant = resolve)))
    const { unmount } = renderHook(() => useWakeLock())
    unmount()

    const late = new FakeSentinel()
    grant(late)
    await waitFor(() => expect(late.release).toHaveBeenCalled())
  })

  it('swallows request errors', async () => {
    request.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'))
    expect(() => renderHook(() => useWakeLock())).not.toThrow()
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1))
  })

  it('is a no-op when the API is unsupported', () => {
    Reflect.deleteProperty(navigator, 'wakeLock')
    const add = vi.spyOn(document, 'addEventListener')
    const { unmount } = renderHook(() => useWakeLock())
    unmount()
    expect(add).not.toHaveBeenCalledWith('visibilitychange', expect.anything())
  })
})
