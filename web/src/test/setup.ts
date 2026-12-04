import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import i18n, { initI18n } from '../i18n'

initI18n('he')

beforeEach(async () => {
  await i18n.changeLanguage('he')
})

afterEach(() => cleanup())
