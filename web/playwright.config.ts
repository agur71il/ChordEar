import { defineConfig, devices } from '@playwright/test'

const PORT = 4180

// WebKit projects run by default (CI and locally; Playwright's Windows WebKit build works on ARM64
// but has no Web Audio, so mic tests self-skip there). Set PW_WEBKIT=0 to skip WebKit entirely.
const webkitEnabled = process.env.PW_WEBKIT !== '0'
const mobileOnly = /mobile\.spec\.ts$/

export default defineConfig({
  testDir: './e2e',
  // Each mic scenario records for 10s, so allow generous per-test time.
  timeout: 45_000,
  expect: { timeout: 5_000 },
  fullyParallel: true,
  // Timing-sensitive (real 10 s recordings, sync assertions): don't oversubscribe the machine.
  // PW_WORKERS overrides (e.g. PW_WORKERS=4).
  workers: process.env.PW_WORKERS ? Number(process.env.PW_WORKERS) : process.env.CI ? 3 : '50%',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  // The microphone is faked per page by e2e/fakeMic.ts, so no engine-specific media flags are needed.
  projects: [
    { name: 'desktop-chrome', use: { ...devices['Desktop Chrome'] }, testIgnore: mobileOnly },
    { name: 'android-chrome', use: { ...devices['Pixel 7'] } },
    ...(webkitEnabled
      ? [
          { name: 'iphone-safari', use: { ...devices['iPhone 14'] } },
          { name: 'iphone-se', use: { ...devices['iPhone SE'] } },
        ]
      : []),
  ],
  webServer: {
    // --bypass-lock: tolerate other local `vite preview` processes (e.g. a dev's own preview).
    command: `npx vite build --outDir dist-e2e --emptyOutDir --bypass-lock && npx vite preview --outDir dist-e2e --port ${PORT} --strictPort --bypass-lock`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
