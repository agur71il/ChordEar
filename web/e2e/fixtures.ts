import { test as base, expect, type Page } from '@playwright/test'
import { installFakeMic, supportsFakeMic, type MicMode } from './fakeMic'

export { expect }

/** Hebrew UI strings (default language) used by the specs. */
export const he = {
  listen: 'האזן',
  listening: /מאזין/,
  /** The home screen's button to the search screen. */
  findSong: 'חיפוש ידני',
  songField: 'שיר או זמר',
  transposeUp: 'העלה טון',
  key: 'טון',
  keyCapo: /^טון .*, קאפו/,
  home: 'ChordEar – מסך הבית',
  favorite: 'שמור במועדפים',
  favorites: 'מועדפים',
  syncedToLine: 'סונכרן לשורה זו',
  backToCurrentLine: 'חזרה לשורה הנוכחית',
  fontLarger: 'טקסט גדול יותר',
  close: 'סגור',
  play: 'נגן',
  micDenied: 'הגישה למיקרופון נדחתה',
  switchLanguage: 'English',
}

export const DEMO_TITLE = 'שיר לדוגמה'

export const test = base.extend<{ mic: MicMode }>({
  /** Fake microphone behaviour; override with `test.use({ mic: 'denied' })`. */
  mic: ['granted', { option: true }],
  page: async ({ page, mic }, provide) => {
    // Keep the tests hermetic: no external font requests.
    await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.abort())
    await installFakeMic(page, mic)
    await provide(page)
  },
})

/** Skips the current test when the browser build cannot record audio (call after navigating). */
export async function requireMic(page: Page) {
  test.skip(!(await supportsFakeMic(page)), 'This browser build has no Web Audio (e.g. Playwright WebKit on Windows)')
}

/** Opens the app in offline demo mode (no backend). */
export async function openApp(page: Page) {
  await page.goto('/?demo')
  await expect(page.getByRole('button', { name: he.listen })).toBeVisible()
}

export const lyrics = (page: Page) => page.locator('ol.lyrics')

export const chordsOfLine = (page: Page, index: number) =>
  lyrics(page).locator('li').nth(index).locator('.chord bdi').allTextContents()

/** Index of the highlighted (current) lyric line, or -1. */
export const currentLineIndex = (page: Page) =>
  lyrics(page)
    .locator('li')
    .evaluateAll((items) => items.findIndex((li) => li.getAttribute('aria-current') === 'true'))

/** Home → "Find a song" → types the song and searches (Hebrew UI by default). */
export async function searchSong(page: Page, title: string, ui = { findSong: he.findSong, songField: he.songField }) {
  await page.getByRole('button', { name: ui.findSong }).click()
  await page.getByRole('searchbox', { name: ui.songField, exact: true }).fill(title)
  await page.getByRole('searchbox', { name: ui.songField, exact: true }).press('Enter')
}

export async function searchDemoSong(page: Page) {
  await searchSong(page, DEMO_TITLE)
  await openFirstResult(page)
}

/** On the song search screen: taps the first result and waits for the song. */
export async function openFirstResult(page: Page) {
  await page.locator('.result-list .result-item').first().click()
  await expect(page.getByRole('heading', { name: DEMO_TITLE })).toBeVisible()
}
