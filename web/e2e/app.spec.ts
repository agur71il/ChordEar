import type { Page } from '@playwright/test'
import { RECENT_KEY } from '../src/hooks/useRecentSongs'
import { SONG_CACHE_KEY, SONG_CACHE_VERSION, songKey } from '../src/songCache'
import {
  DEMO_TITLE,
  chordsOfLine,
  currentLineIndex,
  expect,
  he,
  lyrics,
  openApp,
  openFirstResult,
  requireMic,
  searchDemoSong,
  searchSong,
  test,
} from './fixtures'

test.describe('identify by microphone', () => {
  test('tap mic → listening → song opens RTL with chords and follows along', async ({ page }) => {
    await openApp(page)
    await requireMic(page)
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')

    await page.getByRole('button', { name: he.listen }).click()
    await expect(page.getByText(he.listening)).toBeVisible()

    // Progressive recognition: the demo API matches the first ~4s snapshot, well before the 10s recording ends.
    await expect(page.getByRole('heading', { name: DEMO_TITLE })).toBeVisible({ timeout: 9_000 })
    await expect(lyrics(page)).toHaveAttribute('dir', 'rtl')
    expect(await chordsOfLine(page, 0)).toEqual(['Am', 'F'])

    // Synced to the recording start, so we are already ~4s in (first line, 2–6s).
    const start = await currentLineIndex(page)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(start).toBeLessThanOrEqual(1)
    await expect.poll(() => currentLineIndex(page), { timeout: 8_000 }).toBeGreaterThan(start)
  })
})

test.describe('microphone denied', () => {
  test.use({ mic: 'denied' })

  test('shows an alert when microphone access is denied', async ({ page }) => {
    await openApp(page)
    await requireMic(page)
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

  for (const { lang, text, dir } of [
    { lang: 'en', text: 'שורה בעברית לצורך בדיקה', dir: 'rtl' },
    { lang: 'he', text: 'An English line for this test', dir: 'ltr' },
  ] as const) {
    test(`cached lyrics use displayed ${dir} words instead of ${lang} metadata and highlight without reflow`, async ({ page }) => {
      const song = {
        title: 'Cached song',
        artist: 'Cached artist',
        lang,
        synced: true,
        sources: { lyrics: 'demo', chords: 'demo' },
        lines: [
          { timeMs: 0, text: 'Outdated lyric text', matched: true, segments: [{ chord: 'G/B', text }] },
          {
            timeMs: 4_000,
            text: Array(8).fill(text).join(' '),
            matched: true,
            segments: Array.from({ length: 8 }, () => ({ chord: 'Am', text: `${text} ` })),
          },
        ],
      }
      await page.evaluate(({ song, recentKey, cacheKey, version, key }) => {
        localStorage.setItem(recentKey, JSON.stringify([{ title: song.title, artist: song.artist }]))
        localStorage.setItem(cacheKey, JSON.stringify({ [key]: { song, savedAt: Date.now(), v: version } }))
      }, { song, recentKey: RECENT_KEY, cacheKey: SONG_CACHE_KEY, version: SONG_CACHE_VERSION, key: songKey(song) })
      await page.reload()
      await page.getByRole('button', { name: /^Cached song/ }).click()

      await expect(lyrics(page)).toHaveAttribute('dir', dir)
      const first = lyrics(page).locator('li').first()
      await expect(first.locator('.lyric')).toHaveText(text)
      await expect(first.locator('.chord bdi')).toHaveAttribute('dir', 'ltr')
      await expect(first.locator('.chord bdi')).toHaveText('G/B')

      const line = lyrics(page).locator('li').nth(1)
      const layout = () => line.evaluate((el) => {
        const rect = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return {
          width: rect.width,
          height: rect.height,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          transform: style.transform,
          words: [...el.querySelectorAll('.lyric')].map((word) => {
            const box = word.getBoundingClientRect()
            return { x: box.x - rect.x, y: box.y - rect.y, width: box.width, height: box.height }
          }),
        }
      })
      await page.evaluate(() => document.fonts.ready)
      const before = await layout()
      // The fixture must wrap already, so this catches extra wrapping as well as scaling.
      expect(new Set(before.words.map((word) => word.y)).size).toBeGreaterThan(1)
      await line.press('Shift+Enter')
      await expect(line).toHaveAttribute('aria-current', 'true')
      await expect.poll(layout).toEqual(before)
      await expect(line).toHaveCSS('transform', 'none')
      await expect.poll(() => line.evaluate((el) => {
        const style = getComputedStyle(el)
        return style.backgroundColor !== 'rgba(0, 0, 0, 0)' && style.boxShadow !== 'none'
      })).toBe(true)
      await expect(line).toHaveCSS('box-shadow', new RegExp(`(?:^|\\s)${dir === 'rtl' ? '-3' : '3'}px 0px`))
    })
  }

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

  test('re-sync microphone shows a recording badge on its icon', async ({ page }) => {
    await requireMic(page)
    await searchDemoSong(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const button = page.getByRole('button', { name: 'סנכרן מחדש' })
    const dot = button.locator('.resync-icon .mic-on-dot')
    await expect(dot).toHaveCount(0)

    await button.click()
    await expect(button).toHaveAttribute('aria-busy', 'true')
    await expect(button).toBeDisabled()
    await expect(dot).toBeVisible()
    await expect(dot).toHaveCSS('animation-name', 'none')
    const iconBox = (await button.locator('.resync-icon').boundingBox())!
    const dotBox = (await dot.boundingBox())!
    expect(dotBox.x).toBeLessThan(iconBox.x + iconBox.width)
    expect(dotBox.x + dotBox.width).toBeGreaterThan(iconBox.x)
    expect(dotBox.y).toBeLessThan(iconBox.y + iconBox.height)
    expect(dotBox.y + dotBox.height).toBeGreaterThan(iconBox.y)

    await expect(dot).toHaveCount(0, { timeout: 10_000 })
    await expect(button).toBeEnabled()
    await expect(button).toHaveAttribute('aria-busy', 'false')
  })

  test('transpose +2 turns Am into Bm', async ({ page }) => {
    await searchDemoSong(page)
    await page.getByRole('button', { name: he.keyCapo }).click()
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
  await searchSong(page, DEMO_TITLE, { findSong: 'Manual search', songField: 'Song or singer' })
  await openFirstResult(page)
  await expect(page.getByRole('button', { name: /^Key Am, capo 0$/ })).toBeVisible()
  await expect(lyrics(page)).toHaveAttribute('dir', 'rtl')
})

test.describe('navigation', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
  })

  test('the logo in the song header returns home; there is no separate home button', async ({ page }) => {
    const icon = page.getByRole('button', { name: 'ChordEar – מסך הבית' }).locator('img')
    await expect(icon).toBeVisible()
    await expect.poll(() => icon.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
    await searchDemoSong(page)
    await expect(page.getByRole('button', { name: 'בית', exact: true })).toHaveCount(0)
    // One header row: logo, rate, favorite, player, ⋮ and "report a problem"; title, artist and credit below it.
    const header = page.locator('.song-header')
    const top = async (name: string | RegExp) => Math.round((await header.getByRole('button', { name }).boundingBox())!.y)
    const logoTop = await top(he.home)
    for (const name of ['אפשרויות נוספות', 'דיווח על בעיה', 'שמור במועדפים']) expect(Math.abs((await top(name)) - logoTop)).toBeLessThan(6)
    const titleBox = (await header.getByRole('heading', { name: DEMO_TITLE }).boundingBox())!
    expect(titleBox.y).toBeGreaterThan(logoTop + 30)
    await expect(header.getByText('אקורדים: demo')).toBeVisible()
    await page.getByRole('button', { name: he.home, exact: true }).click()
    await expect(page.getByRole('button', { name: he.listen })).toBeVisible()
    await expect(page).toHaveURL(/\?demo$/)

    await searchDemoSong(page)
    await page.getByRole('button', { name: 'ChordEar – מסך הבית' }).click()
    await expect(page.getByRole('button', { name: he.listen })).toBeVisible()
  })

  test('browser Back restores search results, then home, and keeps ?demo', async ({ page }) => {
    await searchDemoSong(page)
    await page.goBack()
    await expect(page.getByRole('searchbox', { name: he.songField, exact: true })).toHaveValue(DEMO_TITLE)
    await expect(page.locator('.result-list .result-item')).toHaveCount(1)
    await expect(page).toHaveURL(/\?demo$/)
    await page.goBack()
    await expect(page.getByRole('button', { name: he.listen })).toBeVisible()
    await expect(page).toHaveURL(/\?demo$/)
    // Still in demo mode: searching works offline.
    await searchDemoSong(page)
  })

  test('Back and Forward restore a song without restarting its lookup', async ({ page }) => {
    await searchDemoSong(page)
    await page.getByRole('button', { name: he.play }).click()
    await page.goBack()
    await expect(page.getByRole('searchbox', { name: he.songField, exact: true })).toHaveValue(DEMO_TITLE)
    await page.goForward()
    await expect(page.getByRole('heading', { name: DEMO_TITLE })).toBeVisible()
    await expect(page.getByRole('button', { name: he.play })).toBeVisible()
    await page.goBack()
    await openFirstResult(page)
    await page.goBack()
    await expect(page.locator('.result-list .result-item')).toHaveCount(1)
    await page.goBack()
    await expect(page.getByRole('button', { name: he.listen })).toBeVisible()
  })

  test('Back from help returns to the search, while the app logo skips to home', async ({ page }) => {
    await searchSong(page, DEMO_TITLE)
    await page.getByRole('button', { name: 'עזרה', exact: true }).click()
    await page.goBack()
    await expect(page.getByRole('searchbox', { name: he.songField, exact: true })).toHaveValue(DEMO_TITLE)
    await expect(page.locator('.result-list .result-item')).toHaveCount(1)
    await openFirstResult(page)
    await page.getByRole('button', { name: he.home, exact: true }).click()
    await expect(page.getByRole('button', { name: he.listen })).toBeVisible()
    // A new route after Home must not revisit the abandoned search/song chain.
    await page.getByRole('button', { name: 'עזרה', exact: true }).click()
    await page.goBack()
    await expect(page.getByRole('button', { name: he.listen })).toBeVisible()
  })

  test('Back restores the same surprise draw instead of drawing new songs', async ({ page }) => {
    await page.getByRole('button', { name: 'תפתיע אותי', exact: true }).click()
    const results = page.locator('.result-list .result-item')
    await expect(results).toHaveCount(5)
    const before = await results.locator('.result-title').allTextContents()
    await results.first().click()
    await expect(lyrics(page)).toBeVisible()
    await page.goBack()
    await expect(results).toHaveCount(5)
    expect(await results.locator('.result-title').allTextContents()).toEqual(before)
  })
})

test('favorites are saved and listed on the home screen', async ({ page }) => {
  await openApp(page)
  await searchDemoSong(page)
  const heart = page.getByRole('button', { name: he.favorite })
  await heart.click()
  await expect(heart).toHaveAttribute('aria-pressed', 'true')

  await page.reload()
  await expect(page.getByRole('button', { name: he.listen })).toBeVisible()
  const favorites = page.getByRole('region', { name: he.favorites })
  await favorites.getByRole('button', { name: new RegExp(`^${DEMO_TITLE}`) }).click()
  await expect(page.getByRole('heading', { name: DEMO_TITLE })).toBeVisible()
  await expect(page.getByRole('button', { name: he.favorite })).toHaveAttribute('aria-pressed', 'true')
})

test.describe('sync by long press', () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page)
    await searchDemoSong(page)
  })

  async function press(page: Page, index: number, ms: number) {
    const box = (await lyrics(page).locator('li').nth(index).locator('.lyric').first().boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await page.waitForTimeout(ms)
    await page.mouse.up()
  }

  test('holding a line jumps there and plays; a short tap does not', async ({ page }) => {
    await press(page, 4, 100)
    await page.waitForTimeout(300)
    expect(await currentLineIndex(page)).toBe(-1)
    await expect(page.getByRole('button', { name: he.play })).toBeVisible()

    // Watch for the (short-lived) toast before pressing, so a slow machine can't miss it.
    const toast = page.getByText(he.syncedToLine).waitFor({ state: 'visible', timeout: 10_000 })
    await press(page, 4, 900)
    await toast
    await expect.poll(() => currentLineIndex(page)).toBe(4)
    await expect(page.getByRole('button', { name: 'השהה' })).toBeVisible()
  })
})

test('key/capo popover stays open while the song plays', async ({ page }) => {
  await openApp(page)
  await searchDemoSong(page)
  await page.getByRole('button', { name: he.play }).click()
  await page.getByRole('button', { name: he.keyCapo }).click()
  const popover = page.getByRole('dialog', { name: 'טון וקאפו' })
  await expect(popover).toBeVisible()
  await popover.getByRole('button', { name: 'העלה קאפו' }).click()
  await expect(page.getByRole('button', { name: /^טון Am, קאפו 1$/ })).toBeVisible()

  await expect.poll(() => currentLineIndex(page), { timeout: 8_000 }).toBeGreaterThanOrEqual(1)
  await expect(popover).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(popover).toBeHidden()
})
