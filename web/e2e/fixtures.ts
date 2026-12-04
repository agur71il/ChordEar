import { test as base, expect, type Page } from '@playwright/test'

export { expect }

/** Hebrew UI strings (default language) used by the specs. */
export const he = {
  listen: 'האזן',
  listening: /מאזין/,
  search: 'או חפש שיר / אמן…',
  transposeUp: 'העלה טון',
  key: 'טון',
  play: 'נגן',
  micDenied: 'הגישה למיקרופון נדחתה',
  switchLanguage: 'English',
}

export const DEMO_TITLE = 'שיר לדוגמה'

export const test = base.extend({
  page: async ({ page }, provide) => {
    // Keep the tests hermetic: no external font requests.
    await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.abort())
    await provide(page)
  },
})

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

export async function searchDemoSong(page: Page) {
  await page.getByRole('searchbox', { name: he.search }).fill(DEMO_TITLE)
  await page.getByRole('searchbox', { name: he.search }).press('Enter')
  await expect(page.getByRole('heading', { name: DEMO_TITLE })).toBeVisible()
}
