import { deviceId } from '../feedback/context'
import { recordEvent } from '../feedback/events'
import type { InstallBrowser } from '../platform'

/** Steps of installing the app (must match INSTALL_STAGES in functions/src/stats.ts). */
export type InstallStage = 'offered' | 'prompted' | 'accepted' | 'dismissed' | 'error' | 'installed' | 'hint'
/** What happened when a YouTube video could not play (must match PLAYER_OUTCOMES in functions/src/stats.ts). */
export type PlayerOutcome = 'blocked' | 'error' | 'switched' | 'none-left'

export type PostStat = (report: Record<string, string | number>) => void

/** sendBeacon to /api/stats (text/plain: no CORS preflight); fire and forget. */
function defaultPost(report: Record<string, string | number>) {
  const url = `${(import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '')}/api/stats`
  const body = JSON.stringify(report)
  try {
    if (typeof navigator !== 'undefined' && navigator.sendBeacon?.(url, new Blob([body], { type: 'text/plain' }))) return
    void fetch(url, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(() => {})
  } catch {
    // Statistics are best effort.
  }
}

const common = (uiLang: string) => ({
  device: deviceId(),
  version: (typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev').slice(0, 40),
  uiLang: uiLang.slice(0, 8),
})

/**
 * Records a step of installing the app: in the recent events (sent with "report a problem") and in the server's log,
 * so a failed install (which browser, what error) can be seen even when the user doesn't report it.
 */
export function reportInstall(stage: InstallStage, browser: InstallBrowser, uiLang: string, error?: string, post: PostStat = defaultPost) {
  recordEvent('install', { stage, browser, ...(error ? { error } : {}) })
  post({ kind: 'install', stage, browser, ...common(uiLang), ...(error ? { error: error.slice(0, 120) } : {}) })
}

/** Records a YouTube video that could not play (and whether another version was tried), likewise. */
export function reportPlayer(
  outcome: PlayerOutcome,
  info: { videoId: string; title: string; code?: number },
  uiLang: string,
  post: PostStat = defaultPost,
) {
  recordEvent('player', { outcome, videoId: info.videoId, title: info.title, ...(info.code !== undefined ? { code: info.code } : {}) })
  post({
    kind: 'player',
    outcome,
    videoId: info.videoId.slice(0, 64),
    title: info.title.slice(0, 120),
    ...(info.code !== undefined ? { code: info.code } : {}),
    ...common(uiLang),
  })
}
