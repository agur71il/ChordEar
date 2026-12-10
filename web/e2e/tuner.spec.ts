import { expect, he, openApp, requireMic, test } from './fixtures'

test('the guitar tuner hears the microphone and names the note', async ({ page }) => {
  await openApp(page)
  await requireMic(page)
  await page.getByRole('button', { name: 'כיוון גיטרה' }).click()
  await expect(page.getByRole('heading', { name: 'כיוון גיטרה' })).toBeVisible()
  // The fake microphone plays a steady 440 Hz tone: A4, far above the high E string.
  const display = page.locator('.tuner-display')
  await expect(display.locator('.tuner-note')).toHaveText('A4', { timeout: 8_000 })
  await expect(display).toContainText('440')
  await expect(display).toContainText(/גבוה ב-\d+ סנט/)
  await expect(page.getByText(/המיקרופון פועל – רק לכיוון/)).toBeVisible()

  await page.getByRole('button', { name: 'סגור' }).click()
  await expect(page.getByRole('button', { name: he.listen })).toBeVisible()
})
