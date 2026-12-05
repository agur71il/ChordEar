import type { Page } from '@playwright/test'
import { DEMO_TITLE, currentLineIndex, expect, he, lyrics, openApp, openFirstResult, requireMic, searchDemoSong, searchSong, test } from './fixtures'

// Runs on the phone projects only (see playwright.config.ts).

const en = {
  findSong: 'Find a song',
  songField: 'Song',
  transposeUp: 'Transpose up',
  keyCapo: /^Key .*, capo/,
}

const MIN_TAP = 40

async function expectNoHorizontalScroll(page: Page, where: string) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(scrollWidth, `${where}: page is wider than the viewport`).toBeLessThanOrEqual(innerWidth)
}

/** Visible buttons whose bounding box is smaller than MIN_TAP×MIN_TAP. */
const smallTapTargets = (page: Page) =>
  page.evaluate((min) => {
    const label = (el: Element) =>
      (el.getAttribute('aria-label') || el.textContent || el.className || el.tagName).trim().slice(0, 30)
    return [...document.querySelectorAll('button, [role="button"], input[type="submit"]')]
      .map((el) => ({ el, rect: el.getBoundingClientRect(), style: getComputedStyle(el) }))
      .filter(({ rect, style }) => rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden')
      .filter(({ rect }) => rect.width < min || rect.height < min)
      .map(({ el, rect }) => `${label(el)} (${Math.round(rect.width)}×${Math.round(rect.height)})`)
  }, MIN_TAP)

async function expectTapTargets(page: Page, where: string) {
  const offenders = await smallTapTargets(page)
  if (offenders.length) {
    console.log(`[${test.info().project.name}] ${where}: tap targets < ${MIN_TAP}px:\n  ${offenders.join('\n  ')}`)
    test.info().annotations.push({ type: 'small tap targets', description: `${where}: ${offenders.join(', ')}` })
  }
  expect(offenders, `${where}: buttons smaller than ${MIN_TAP}×${MIN_TAP}`).toEqual([])
}

/** Whether the current lyric line is inside the viewport and not covered (e.g. by a sticky bar). */
const currentLineVisible = (page: Page) =>
  lyrics(page)
    .locator('li[aria-current="true"]')
    .evaluate((li) => {
      const r = li.getBoundingClientRect()
      if (r.top < 0 || r.bottom > window.innerHeight || r.left < 0 || r.right > window.innerWidth) return false
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      return !!hit && li.contains(hit)
    })

async function expectInViewport(page: Page, box: { x: number; y: number; width: number; height: number } | null) {
  const { innerWidth, innerHeight } = await page.evaluate(() => ({
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  }))
  expect(box).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(innerWidth)
  expect(box!.y + box!.height).toBeLessThanOrEqual(innerHeight)
}

async function rotate(page: Page) {
  const { width, height } = page.viewportSize()!
  await page.setViewportSize({ width: height, height: width })
}

test.beforeEach(({ isMobile }) => {
  test.skip(!isMobile, 'Mobile-only checks')
})

test.describe('layout', () => {
  test('no horizontal scroll on home and song screens (he)', async ({ page }) => {
    await openApp(page)
    await expectNoHorizontalScroll(page, 'home (he)')
    await searchDemoSong(page)
    await expectNoHorizontalScroll(page, 'song (he)')
  })

  test('no horizontal scroll on home and song screens (en)', async ({ page }) => {
    await openApp(page)
    await page.getByRole('button', { name: he.switchLanguage }).click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expectNoHorizontalScroll(page, 'home (en)')
    await searchSong(page, DEMO_TITLE, { findSong: en.findSong, songField: en.songField })
    await expectNoHorizontalScroll(page, 'search results (en)')
    await openFirstResult(page)
    await expect(page.getByRole('button', { name: en.keyCapo })).toBeVisible()
    await expectNoHorizontalScroll(page, 'song (en)')
    await page.getByRole('button', { name: en.keyCapo }).tap()
    await expect(page.getByRole('button', { name: en.transposeUp })).toBeVisible()
    await expectNoHorizontalScroll(page, 'song + key/capo popover (en)')
    await page.getByRole('button', { name: 'Capo up' }).tap()
    await page.getByRole('button', { name: 'Capo up' }).tap()
    // The footer stays a single row even with "Am  [Capo 2]" in the button.
    const tops = await page
      .locator('.song-footer > button, .song-footer > div > button')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
    expect(new Set(tops).size, `footer button tops: ${tops}`).toBe(1)
  })

  test('visible buttons are at least 40×40 on the home screen', async ({ page }) => {
    await openApp(page)
    await expectTapTargets(page, 'home')
  })

  test('visible buttons are at least 40×40 on the song screen', async ({ page }) => {
    await openApp(page)
    await searchDemoSong(page)
    await expectTapTargets(page, 'song')
    await page.getByRole('button', { name: he.keyCapo }).tap()
    await expectTapTargets(page, 'song + key/capo popover')
  })

  test('search input font-size is at least 16px (avoids iOS focus zoom)', async ({ page }) => {
    await openApp(page)
    await page.getByRole('button', { name: he.findSong }).click()
    const fontSize = await page
      .getByRole('searchbox', { name: he.songField, exact: true })
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
    expect(fontSize).toBeGreaterThanOrEqual(16)
  })
})

test('song screen in landscape keeps the current line visible', async ({ page }) => {
  await openApp(page)
  await searchDemoSong(page)
  await rotate(page)
  await expectNoHorizontalScroll(page, 'song (landscape)')

  await page.getByRole('button', { name: he.play }).tap()
  // Lines start at 2s, 6s, 10s…; by line 3 an unscrolled landscape page would have lost it.
  await expect.poll(() => currentLineIndex(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
  await expect.poll(() => currentLineVisible(page), { timeout: 3_000 }).toBe(true)
  // The topbar is hidden in landscape: the song header's own home button stays reachable.
  await expectInViewport(page, await page.getByRole('button', { name: 'בית', exact: true }).boundingBox())
})

for (const orientation of ['portrait', 'landscape'] as const) {
  test(`key/capo popover does not cover the current line (${orientation})`, async ({ page }) => {
    await openApp(page)
    await searchDemoSong(page)
    if (orientation === 'landscape') await rotate(page)
    await page.getByRole('button', { name: he.keyCapo }).tap()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByRole('button', { name: he.play }).tap()
    await expect.poll(() => currentLineIndex(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
    await expect.poll(() => currentLineVisible(page), { timeout: 3_000 }).toBe(true)
    await expect(page.getByRole('dialog')).toBeVisible()
    await expectInViewport(page, await page.getByRole('dialog').boundingBox())
    await expectNoHorizontalScroll(page, `popover (${orientation})`)
    // The last line can still be scrolled above the popover (jump there with the keyboard shortcut).
    await lyrics(page).locator('li').last().press('Shift+Enter')
    await expect.poll(() => currentLineIndex(page)).toBe(6)
    await expect.poll(() => currentLineVisible(page), { timeout: 3_000 }).toBe(true)
  })
}

test('tap mic → listening → song', async ({ page }) => {
  await openApp(page)
  await requireMic(page)
  await page.getByRole('button', { name: he.listen }).tap()
  await expect(page.getByText(he.listening)).toBeVisible()
  await expect(page.getByRole('heading', { name: DEMO_TITLE })).toBeVisible({ timeout: 15_000 })
  await expect(lyrics(page).locator('li[aria-current="true"]')).toBeVisible()
})

test.describe('chord popup', () => {
  for (const orientation of ['portrait', 'landscape'] as const) {
    test(`opens on tap and fits the viewport (${orientation})`, async ({ page }) => {
      await openApp(page)
      await searchDemoSong(page)
      if (orientation === 'landscape') await rotate(page)

      await lyrics(page).locator('.chord-button').first().tap()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.getByRole('img')).toBeVisible()
      await expectInViewport(page, await dialog.boundingBox())

      await dialog.getByRole('button').tap()
      await expect(dialog).toBeHidden()
    })
  }
})

test('scrolling the lyrics while playing stops following until "back to current line"', async ({ page, browserName }) => {
  await openApp(page)
  await searchDemoSong(page)
  await rotate(page)
  // Big text: the lyrics are much taller than the screen.
  await page.getByRole('button', { name: he.keyCapo }).tap()
  for (let i = 0; i < 10; i++) await page.getByRole('button', { name: he.fontLarger }).tap()
  await page.getByRole('button', { name: he.close }).tap()
  const scrollY = () => page.evaluate(() => Math.round(window.scrollY))
  const backButton = page.getByRole('button', { name: he.backToCurrentLine })

  await page.getByRole('button', { name: he.play }).tap()
  // Following: the page scrolls down with the song.
  await expect.poll(() => currentLineIndex(page), { timeout: 15_000 }).toBeGreaterThanOrEqual(2)
  await expect.poll(scrollY).toBeGreaterThan(0)
  await expect(backButton).toBeHidden()

  // The user scrolls back to the top.
  if (browserName === 'chromium') {
    // Real touch drags down the lyrics (mouse.wheel doesn't scroll emulated phones).
    const cdp = await page.context().newCDPSession(page)
    for (let drag = 0; drag < 3; drag++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 200, y: 100 }] })
      for (let y = 115; y <= 370; y += 15) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 200, y }] })
      }
      // Hold still before lifting: no fling, which would swallow the next tap.
      await page.waitForTimeout(150)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
  } else {
    // WebKit has no wheel/touch-drag input on emulated phones: signal the gesture, then scroll.
    await page.evaluate(() => {
      window.dispatchEvent(new WheelEvent('wheel', { deltaY: -5_000 }))
      window.scrollTo({ top: 0, behavior: 'instant' })
    })
  }
  await expect.poll(scrollY).toBe(0)
  await expect(backButton).toBeVisible()

  // The song keeps playing and highlighting, but the page stays where the user put it.
  const line = await currentLineIndex(page)
  await expect.poll(() => currentLineIndex(page), { timeout: 6_000 }).toBeGreaterThan(line)
  await page.waitForTimeout(1_000)
  expect(await scrollY()).toBe(0)

  await backButton.tap()
  await expect(backButton).toBeHidden()
  await expect.poll(() => currentLineVisible(page), { timeout: 3_000 }).toBe(true)
  expect(await scrollY()).toBeGreaterThan(0)
})
