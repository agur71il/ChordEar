import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import i18n, { initI18n } from '../i18n'

initI18n('he')

// Node 25+ exposes an unusable global `localStorage` (without --localstorage-file) that shadows jsdom's.
if (typeof globalThis.localStorage?.clear !== 'function') {
  const data = new Map<string, string>()
  const storage: Storage = {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (key) => data.get(key) ?? null,
    key: (index) => [...data.keys()][index] ?? null,
    removeItem: (key) => void data.delete(key),
    setItem: (key, value) => void data.set(key, String(value)),
  }
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
}

beforeEach(async () => {
  localStorage.clear()
  await i18n.changeLanguage('he')
})

afterEach(() => cleanup())
