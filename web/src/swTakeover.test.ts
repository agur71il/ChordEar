import { describe, expect, it, vi } from 'vitest'
import script from '../public/sw-takeover.js?raw'

type Listener = (event: { waitUntil: (p: Promise<unknown>) => void }) => void

/** Runs public/sw-takeover.js against a fake service worker with the given cached URLs. */
async function worker(cachedUrls: string[]) {
  const listeners: Record<string, Listener> = {}
  const windows = [{ url: 'https://chordear.web.app/', navigate: vi.fn(async () => null) }]
  const self = {
    addEventListener: (type: string, listener: Listener) => void (listeners[type] = listener),
    skipWaiting: vi.fn(async () => {}),
    clients: { claim: vi.fn(async () => {}), matchAll: vi.fn(async () => windows) },
  }
  const caches = {
    keys: async () => ['workbox-precache-v2-https://chordear.web.app/'],
    open: async () => ({ keys: async () => cachedUrls.map((url) => ({ url })) }),
  }
  new Function('self', 'caches', script)(self, caches)
  const run = async (type: string) => {
    let pending: Promise<unknown> = Promise.resolve()
    listeners[type]!({ waitUntil: (p) => void (pending = p) })
    await pending
  }
  await run('install')
  await run('activate')
  await new Promise((resolve) => setTimeout(resolve, 10))
  return { self, windows }
}

describe('sw-takeover.js', () => {
  it('takes over at once from a version without the "Update" button and reloads its windows', async () => {
    const { self, windows } = await worker([
      'https://chordear.web.app/index.html?__WB_REVISION__=1',
      'https://chordear.web.app/registerSW.js?__WB_REVISION__=2',
    ])
    expect(self.skipWaiting).toHaveBeenCalled()
    expect(self.clients.claim).toHaveBeenCalled()
    expect(windows[0]!.navigate).toHaveBeenCalledWith('https://chordear.web.app/')
  })

  it('leaves newer versions alone: their update waits for the user', async () => {
    const { self, windows } = await worker(['https://chordear.web.app/index.html?__WB_REVISION__=1'])
    expect(self.skipWaiting).not.toHaveBeenCalled()
    expect(windows[0]!.navigate).not.toHaveBeenCalled()
  })
})
