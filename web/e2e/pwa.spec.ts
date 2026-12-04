import { expect, test } from './fixtures'

test('serves an installable manifest', async ({ page, request }) => {
  await page.goto('/')

  const href = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(href).toBeTruthy()
  const manifest = await (await request.get(href!)).json()
  expect(manifest).toMatchObject({
    name: 'ChordEar',
    short_name: 'ChordEar',
    display: 'standalone',
    start_url: '/',
    theme_color: '#121212',
    background_color: '#121212',
    lang: 'he',
  })
  const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes)
  expect(sizes).toEqual(expect.arrayContaining(['192x192', '512x512']))
  for (const icon of manifest.icons as { src: string; type: string }[]) {
    const res = await request.get(`/${icon.src}`)
    expect(res.ok(), icon.src).toBe(true)
    expect(res.headers()['content-type']).toContain(icon.type)
  }
})

test('registers the service worker', async ({ page }) => {
  await page.goto('/')
  test.skip(
    !(await page.evaluate(() => 'serviceWorker' in navigator)),
    'Service workers are unavailable in this browser build (some Playwright WebKit builds)',
  )
  const scope = await page.evaluate(async () => (await navigator.serviceWorker.ready).scope)
  expect(scope).toMatch(/\/$/)
})
