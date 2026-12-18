import type { TFunction } from 'i18next'
import { isIos } from './platform'

/** User-facing message for a microphone failure, with platform-specific help where useful. */
export function micErrorMessage(kind: 'denied' | 'unsupported' | 'interrupted', t: TFunction, ios: boolean = isIos()): string {
  if (kind === 'unsupported') return t('micUnsupported')
  if (kind === 'interrupted') return t('micInterrupted')
  return ios ? `${t('micDenied')} ${t('micDeniedIos')}` : t('micDenied')
}

/** Hint shown up front when the mic can't work at all because the page isn't served over HTTPS. */
export function micContextHint(
  secure: boolean | undefined = typeof window === 'undefined' ? true : window.isSecureContext,
): 'micNeedsHttps' | null {
  return secure === false ? 'micNeedsHttps' : null
}
