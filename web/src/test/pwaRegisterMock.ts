import { useEffect, useState } from 'react'
import { vi } from 'vitest'
import type { RegisterSWOptions } from 'vite-plugin-pwa/types'

/** Vitest stand-in for `virtual:pwa-register/react` (aliased in vite.config.ts). */
export const pwaMock = {
  options: undefined as RegisterSWOptions | undefined,
  updateServiceWorker: vi.fn(async (reload?: boolean) => void reload),
  setNeedRefresh: undefined as ((value: boolean) => void) | undefined,
}

export function useRegisterSW(options?: RegisterSWOptions) {
  const needRefresh = useState(false)
  const offlineReady = useState(false)
  const setNeedRefresh = needRefresh[1]
  useEffect(() => {
    pwaMock.options = options
    pwaMock.setNeedRefresh = setNeedRefresh
  })
  return { needRefresh, offlineReady, updateServiceWorker: pwaMock.updateServiceWorker }
}
