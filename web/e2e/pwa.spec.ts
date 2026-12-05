import { DEMO_TITLE, expect, he, openApp, searchDemoSong, test } from './fixtures'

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

test('"Check for updates" reports the installed version is current', async ({ page }) => {
  await page.goto('/?demo')
  test.skip(
    !(await page.evaluate(() => 'serviceWorker' in navigator)),
    'Without a service worker the button hard-reloads instead',
  )
  await page.evaluate(async () => !!(await navigator.serviceWorker.ready))
  await expect(page.getByText(/^v\d+\.\d+\.\d+ · \d{4}-\d{2}-\d{2} \S+$/)).toBeVisible()
  await page.getByRole('button', { name: 'בדוק עדכונים' }).click()
  await expect(page.getByRole('status')).toHaveText('יש לך את הגרסה העדכנית')
})

test('a recent song can be added to the favorites from the home screen', async ({ page }) => {
  await openApp(page)
  await searchDemoSong(page)
  await page.getByRole('button', { name: he.home, exact: true }).click()

  const heart = page.getByRole('button', { name: `שמור את "${DEMO_TITLE}" במועדפים` })
  await expect(heart).toHaveAttribute('aria-pressed', 'false')
  const box = (await heart.boundingBox())!
  expect(box.width).toBeGreaterThanOrEqual(44)
  expect(box.height).toBeGreaterThanOrEqual(44)
  await heart.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('region', { name: he.favorites })).toContainText(DEMO_TITLE)
})