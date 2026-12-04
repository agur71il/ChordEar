import { describe, expect, it } from 'vitest'
import i18n from './i18n'
import { micContextHint, micErrorMessage } from './micHelp'
import { isIos, isStandalone } from './platform'

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15'
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36'

describe('isIos', () => {
  it('detects iPhone, and iPadOS posing as a desktop Mac via touch points', () => {
    expect(isIos({ userAgent: IPHONE_UA })).toBe(true)
    expect(isIos({ userAgent: MAC_UA, platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true)
    expect(isIos({ userAgent: MAC_UA, platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false)
    expect(isIos({ userAgent: ANDROID_UA, platform: 'Linux armv8l', maxTouchPoints: 5 })).toBe(false)
  })
})

describe('isStandalone', () => {
  const win = (standalone: boolean | undefined, displayModeStandalone: boolean) =>
    ({
      navigator: { standalone },
      matchMedia: (q: string) => ({ matches: displayModeStandalone && q.includes('standalone') }),
    }) as unknown as Window

  it('uses navigator.standalone (iOS) or the display-mode media query', () => {
    expect(isStandalone(win(true, false))).toBe(true)
    expect(isStandalone(win(undefined, true))).toBe(true)
    expect(isStandalone(win(false, false))).toBe(false)
  })
})

describe('micErrorMessage', () => {
  it('adds iOS settings instructions only for a denied mic on iOS', async () => {
    await i18n.changeLanguage('en')
    const t = i18n.t.bind(i18n)
    expect(micErrorMessage('denied', t, true)).toMatch(/denied.*Settings → Safari → Microphone/)
    expect(micErrorMessage('denied', t, false)).not.toMatch(/Settings/)
    expect(micErrorMessage('unsupported', t, true)).toBe(i18n.t('micUnsupported'))
  })
})

describe('micContextHint', () => {
  it('asks for HTTPS only in an insecure context', () => {
    expect(micContextHint(false)).toBe('micNeedsHttps')
    expect(micContextHint(true)).toBeNull()
    expect(micContextHint(undefined)).toBeNull()
  })
})
