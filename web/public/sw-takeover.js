/*
 * Imported by the generated service worker (vite.config.ts: workbox.importScripts).
 *
 * Versions before 5.12.2026 updated by themselves and have no "Update" button, so a newer service worker – which waits
 * for that button – would wait for ever behind them: the browser kept showing, and installing, the old app with its
 * old icon. Only those versions precached /registerSW.js. When this worker replaces one of them it takes over at once
 * and reloads the open windows into the new version; any other update still waits for the user's "Update".
 */
let replacingLegacy = false

async function legacyIsActive() {
  for (const name of await caches.keys()) {
    const requests = await (await caches.open(name)).keys()
    if (requests.some((request) => new URL(request.url).pathname === '/registerSW.js')) return true
  }
  return false
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    legacyIsActive().then((legacy) => {
      replacingLegacy = legacy
      if (legacy) return self.skipWaiting()
    }),
  )
})

self.addEventListener('activate', (event) => {
  if (!replacingLegacy) return
  const claimed = self.clients.claim()
  event.waitUntil(claimed)
  // Once the windows are ours (Firefox refuses to reload a window this worker doesn't control yet), but not inside
  // waitUntil: the reload goes through this worker, which serves only once activated (waiting here would deadlock).
  void claimed
    .then(() => self.clients.matchAll({ type: 'window' }))
    .then((windows) => Promise.all(windows.map((client) => client.navigate(client.url).catch(() => null))))
})
