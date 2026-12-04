import { DEMO_TITLE, chordsOfLine, currentLineIndex, expect, he, lyrics, openApp, searchDemoSong, test } from './fixtures'

test.describe('identify by microphone', () => {
  test('tap mic → listening → song opens RTL with chords and follows along', async ({ page }) => {
    await openApp(page)
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')

    await page.getByRole('button', { name: he.listen }).click()
    await expect(page.getByText(he.listening)).toBeVisible()

    // The recording lasts 10s before the (demo) recognition runs.
    await expect(page.getByRole('heading', { name: DEMO_TITLE })).toBeVisible({ timeout: 15_000 })
    await expect(lyrics(page)).toHaveAttribute('dir', 'rtl')
    expect(await chordsOfLine(page, 0)).toEqual(['Am', 'F'])

    // Synced to the recording start, so we are already ~10s in (third line).
    const start = await currentLineIndex(page)
    expect(start).toBeGreaterThanOrEqual(2)
    await expect.poll(() => currentLineIndex(page), { timeout: 8_000 }).toBeGreaterThan(start)
  })

  test('shows an alert when microphone access is denied', async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () =>
        Promise.reject(new DOMException('Permission denied', 'NotAllowedError'))
    })
    await openApp(page)
    await page.getByRole('button', { name: he.listen }).click()
    await expect(page.getByRole('alert')).toContainText(he.micDenied)
    await expect(page.getByRole('button', { name: he.listen })).toBeVisible()
  })
})

test.describe('song screen', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
  })

  test('manual search opens the song', async ({ page }) => {
    await searchDemoSong(page)
    await expect(lyrics(page)).toHaveAttribute('dir', 'rtl')
    await expect(lyrics(page).locator('li')).toHaveCount(7)
    expect(await chordsOfLine(page, 4)).toEqual(['C', 'G/B'])
  })

  test('highlighted line advances over time', async ({ page }) => {
    await searchDemoSong(page)
    // A searched song opens paused at 0:00 (before the first line at 2s).
    expect(await currentLineIndex(page)).toBe(-1)
    await page.getByRole('button', { name: he.play }).click()

    // Lines start at 2s, 6s, 10s…
    await expect.poll(() => currentLineIndex(page), { timeout: 5_000 }).toBe(0)
    await expect(lyrics(page).locator('li').first()).toHaveClass(/current/)
    await expect.poll(() => currentLineIndex(page), { timeout: 8_000 }).toBe(1)
    await expect(lyrics(page).locator('li').first()).toHaveClass(/past/)
  })

  test('transpose +2 turns Am into Bm', async ({ page }) => {
    await searchDemoSong(page)
    const key = page.getByRole('status', { name: he.key })
    await expect(key).toHaveText('Am')

    const up = page.getByRole('button', { name: he.transposeUp })
    await up.click()
    await up.click()

    await expect(key).toHaveText('Bm')
    expect(await chordsOfLine(page, 0)).toEqual(['Bm', 'G'])
    expect(await chordsOfLine(page, 4)).toEqual(['D', 'A/C#'])
  })
})

test('language switch flips direction and labels to English', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: he.switchLanguage }).click()

  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('button', { name: 'Listen' })).toBeVisible()
  await expect(page.getByText('Tap to identify a song')).toBeVisible()
  await expect(page.getByRole('button', { name: 'עברית' })).toBeVisible()

  // Song lyrics stay RTL (Hebrew song) while the UI is English.
  await page.getByRole('searchbox', { name: 'Or search a song / artist…' }).fill(DEMO_TITLE)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Transpose up' })).toBeVisible()
  await expect(lyrics(page)).toHaveAttribute('dir', 'rtl')
})
