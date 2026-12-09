import type { Page } from '@playwright/test'
import { DEMO_TITLE, currentLineIndex, expect, he, lyrics, openApp, openFirstResult, searchDemoSong, searchSong, test } from './fixtures'

const s = {
  findSong: 'חיפוש שיר',
  song: 'שיר',
  artist: 'זמר/להקה',
  playAlong: 'נגן את השיר ברקע',
  searchButton: 'חפש',
  moreOptions: 'אפשרויות נוספות',
  findOther: /מילים\/אקורדים לא נכונים/,
  helper: 'חיפוש מילים / אקורדים אחרים',
  apply: 'החל',
  player: 'נגן השיר',
  pause: 'השהה',
}

/**
 * Stand-in for https://www.youtube.com/iframe_api: a YT.Player whose time runs in real time while playing.
 * `window.__fakeYT` lets the test move the "video" like a viewer scrubbing it.
 */
const FAKE_IFRAME_API = `
window.YT = { Player: function (el, opts) {
  var self = this, state = 5, base = 0, startedAt = 0;
  var now = function () { return performance.now(); };
  var time = function () { return state === 1 ? base + (now() - startedAt) / 1000 : base; };
  var box = document.createElement('div');
  box.className = 'fake-yt';
  box.style.cssText = 'background:#b00;color:#fff;display:grid;place-items:center;font:700 14px sans-serif';
  box.textContent = '\u25B6 YouTube';
  el.replaceWith(box);
  var set = function (s) {
    base = time(); state = s; startedAt = now();
    if (opts.events.onStateChange) opts.events.onStateChange({ data: s, target: self });
  };
  self.playVideo = function () { set(1); };
  self.pauseVideo = function () { set(2); };
  self.seekTo = function (sec) { base = sec; startedAt = now(); };
  self.getCurrentTime = time;
  self.getPlayerState = function () { return state; };
  self.destroy = function () { box.remove(); };
  window.__fakeYT = self;
  setTimeout(function () { opts.events.onReady({ target: self }); }, 50);
} };
if (window.onYouTubeIframeAPIReady) window.onYouTubeIframeAPIReady();
`

async function mockYouTube(page: Page) {
  await page.route('**/iframe_api', (route) =>
    route.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_IFRAME_API }),
  )
}

// Page routes don't see requests a service worker makes.
test.use({ serviceWorkers: 'block' })

test('new-song search: song + singer fields → results → song', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: he.findSong }).click()
  await expect(page.getByRole('heading', { name: s.findSong })).toBeVisible()
  await expect(page.getByRole('switch', { name: s.playAlong })).not.toBeChecked()

  await page.getByRole('searchbox', { name: s.song, exact: true }).fill(DEMO_TITLE)
  await page.getByRole('searchbox', { name: s.artist }).fill('אמן לדוגמה')
  await page.getByRole('button', { name: s.searchButton, exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: 'תוצאה אחת' })).toBeVisible()
  await openFirstResult(page)
  await expect(lyrics(page).locator('li')).toHaveCount(7)
  await expect(page.getByRole('complementary', { name: s.player })).toHaveCount(0)
})

test('search results say what the sites have; "surprise me" (home) offers 5 songs to pick from', async ({ page }) => {
  await openApp(page)
  await searchSong(page, DEMO_TITLE)
  await expect(page.locator('.result-list .result-item').first()).toContainText('🎸 אקורדים')
  await page.goBack()
  await page.getByRole('button', { name: 'תפתיע אותי' }).click()
  await expect(page.getByRole('status')).toContainText('5 שירים אקראיים')
  await expect(page.locator('.result-list .result-item')).toHaveCount(5)
  await page.getByRole('button', { name: 'תפתיע אותי שוב' }).click()
  await expect(page.locator('.result-list .result-item')).toHaveCount(5)
  await openFirstResult(page)
})

test('the header has comments and help bubbles; help explains the buttons and closes', async ({ page }) => {
  await openApp(page)
  await page.getByRole('button', { name: 'עזרה' }).click()
  await expect(page.getByRole('heading', { name: 'איך משתמשים ב-ChordEar' })).toBeVisible()
  await expect(page.getByText('לחיצה ארוכה על שורה')).toBeVisible()
  await page.getByRole('button', { name: 'הבנתי' }).click()
  await expect(page.getByRole('button', { name: he.listen })).toBeVisible()
  await page.getByRole('button', { name: 'הערות והצעות' }).click()
  await expect(page.getByRole('dialog', { name: 'הערות והצעות' })).toBeVisible()
})

test('helper search from the ⋮ menu applies another chord sheet', async ({ page }) => {
  await openApp(page)
  await searchDemoSong(page)
  await page.getByRole('button', { name: s.moreOptions }).click()
  await page.getByRole('menuitem', { name: s.findOther }).click()

  const sheet = page.getByRole('dialog', { name: s.helper })
  await expect(sheet).toBeVisible()
  await sheet.getByRole('radio', { name: /Nagnu/ }).check()
  await sheet.getByRole('button', { name: s.apply, exact: true }).click()
  await expect(sheet).toBeHidden()
  await expect(page.getByRole('alert')).toContainText('אקורדים מ-Nagnu')
  await expect(page.getByRole('heading', { name: DEMO_TITLE })).toBeVisible()
})

test('playing the song in the background: the lyrics follow the player', async ({ page }) => {
  await mockYouTube(page)
  await openApp(page)
  await searchSong(page, DEMO_TITLE)
  await page.getByRole('switch', { name: s.playAlong }).check()
  await openFirstResult(page)

  const player = page.getByRole('complementary', { name: s.player })
  await expect(player).toBeVisible()
  await expect(player.locator('.fake-yt')).toBeVisible()
  // Autoplay started the (fake) video, which drives the clock.
  await expect(page.getByRole('button', { name: s.pause })).toBeVisible()

  // Scrub the video to 19 s: the clock follows it to line 5 (18–22 s).
  await page.evaluate(() => (window as unknown as { __fakeYT: { seekTo(s: number): void } }).__fakeYT.seekTo(19))
  await expect.poll(() => currentLineIndex(page), { timeout: 2_500, intervals: [100] }).toBe(4)

  // ⏸ in the footer pauses the video too, and the lyrics stop with it.
  await page.getByRole('button', { name: s.pause }).click()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __fakeYT: { getPlayerState(): number } }).__fakeYT.getPlayerState()))
    .toBe(2)
  const time = await page.locator('.song-footer .time').textContent()
  await page.waitForTimeout(1_200)
  await expect(page.locator('.song-footer .time')).toHaveText(time!)
  // The toggle is remembered for the next search.
  expect(await page.evaluate(() => localStorage.getItem('chordear.playAlong'))).toBe('1')
})

test('play the song from the song screen: ⋮ → play along keeps the position, and stops again', async ({ page }) => {
  await mockYouTube(page)
  await openApp(page)
  await searchDemoSong(page)
  // Start the plain clock and let it run a little.
  await page.getByRole('button', { name: he.play }).click()
  await expect.poll(() => currentLineIndex(page), { timeout: 8_000 }).toBeGreaterThanOrEqual(0)
  const lineBefore = await currentLineIndex(page)
  await expect(page.getByRole('complementary', { name: s.player })).toHaveCount(0)

  await page.getByRole('button', { name: 'ניגון השיר' }).click()
  await page.getByRole('menuitemcheckbox', { name: s.playAlong }).click()
  const player = page.getByRole('complementary', { name: s.player })
  await expect(player.locator('.fake-yt')).toBeVisible()
  // The player took over where the lyrics were (not from the start of the song).
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __fakeYT: { getCurrentTime(): number } }).__fakeYT.getCurrentTime()))
    .toBeGreaterThan(0.5)
  expect(await currentLineIndex(page)).toBeGreaterThanOrEqual(lineBefore)

  await page.getByRole('button', { name: 'ניגון השיר' }).click()
  await expect(page.getByRole('menuitemcheckbox', { name: 'הפסק את ניגון השיר' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('menuitemcheckbox', { name: 'הפסק את ניגון השיר' }).click()
  await expect(player).toHaveCount(0)
  await expect(lyrics(page).locator('li')).toHaveCount(7)
})

test('choose the version to play from the song screen', async ({ page }) => {
  await mockYouTube(page)
  await openApp(page)
  await searchDemoSong(page)
  await page.getByRole('button', { name: 'ניגון השיר' }).click()
  await page.getByRole('menuitem', { name: 'בחר את הגרסה לניגון ברקע' }).click()
  const dialog = page.getByRole('dialog', { name: 'גרסה לניגון ברקע' })
  await dialog.getByRole('radio', { name: /Live/ }).check()
  await dialog.getByRole('button', { name: 'נגן גרסה זו' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: s.player }).locator('.fake-yt')).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('chordear.videoChoice'))).toContain('demo-live01')
})
