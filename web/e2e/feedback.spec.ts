import { expect, openApp, searchDemoSong, test, DEMO_TITLE } from './fixtures'

const rateSong = 'דרג את איכות השיר'

test('rates the demo song and posts ratings with diagnostics to /api/feedback', async ({ page }) => {
  const bodies: unknown[] = []
  await page.route('**/api/feedback', async (route) => {
    bodies.push(route.request().postDataJSON())
    await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'abc' }) })
  })
  await openApp(page)
  await searchDemoSong(page)

  // The header ☆ is hidden below 360px (iPhone SE); the ⋮ menu entry works everywhere.
  if ((page.viewportSize()?.width ?? 1000) >= 360) {
    await page.getByRole('button', { name: rateSong }).click()
  } else {
    await page.getByRole('button', { name: 'אפשרויות נוספות' }).click()
    await page.getByRole('menuitem', { name: /דרג/ }).click()
  }
  const dialog = page.getByRole('dialog', { name: rateSong })
  await expect(dialog).toBeVisible()
  await dialog.getByRole('radiogroup', { name: 'זיהוי השיר' }).getByRole('radio', { name: '5 מתוך 5' }).check()
  await dialog.getByRole('radiogroup', { name: 'אקורדים' }).getByRole('radio', { name: '2 מתוך 5' }).check()
  await dialog.getByRole('textbox', { name: 'הערה (לא חובה)' }).fill('האקורדים בפזמון לא נכונים')
  const request = page.waitForRequest('**/api/feedback')
  await dialog.getByRole('button', { name: 'שלח' }).click()
  await request

  await expect(page.getByRole('status').filter({ hasText: 'תודה על המשוב!' })).toBeVisible()
  await expect(dialog).toBeHidden()
  expect(bodies).toHaveLength(1)
  expect(bodies[0]).toMatchObject({
    ratings: { detection: 5, chords: 2 },
    comment: 'האקורדים בפזמון לא נכונים',
    song: { title: DEMO_TITLE, lang: 'he', synced: true, sources: { lyrics: 'demo', chords: 'demo' }, lineCount: 7 },
    context: {
      origin: 'search',
      playback: { longPressResyncs: 0, micResyncs: 0 },
      settings: { transpose: 0, capo: 0, chordsSource: 'demo' },
      app: { uiLang: 'he', online: true },
    },
  })
  const body = bodies[0] as { ratings: Record<string, number>; deviceId: string; context: { app: { version: string } } }
  expect(Object.keys(body.ratings).sort()).toEqual(['chords', 'detection'])
  expect(body.deviceId).toMatch(/^[\w-]+$/)
  expect(body.context.app.version).toBeTruthy()
  await expect(page.locator('.rate-button')).toHaveText('★')
})

test('the rating sheet is reachable from the ⋮ menu and fits a 320px screen', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  // Offline: the rating is queued for later instead of failing.
  await page.route('**/api/feedback', (route) => route.abort('internetdisconnected'))
  await openApp(page)
  await searchDemoSong(page)

  await page.getByRole('button', { name: 'אפשרויות נוספות' }).click()
  await page.getByRole('menuitem', { name: /דרג/ }).click()
  const dialog = page.getByRole('dialog', { name: rateSong })
  await expect(dialog).toBeVisible()
  const box = (await dialog.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(320)
  const star = (await dialog.getByRole('radio', { name: '5 מתוך 5' }).first().boundingBox())!
  expect(star.width).toBeGreaterThanOrEqual(44)
  expect(star.height).toBeGreaterThanOrEqual(44)
  expect(star.x + star.width).toBeLessThanOrEqual(320)

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.getByRole('button', { name: 'אפשרויות נוספות' }).click()
  await page.getByRole('menuitem', { name: /דרג/ }).click()
  await dialog.getByRole('radiogroup', { name: 'סנכרון' }).getByRole('radio', { name: '1 מתוך 5' }).check()
  await dialog.getByRole('button', { name: 'שלח' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'תודה על המשוב!' })).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('chordear.feedbackQueue') ?? '[]').length))
    .toBe(1)
})
