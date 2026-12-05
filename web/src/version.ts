/** App version from web/package.json. */
export const appVersion: string = __APP_VERSION__
/** ISO timestamp of the build. */
export const buildTime: string = __BUILD_TIME__
/** Short git commit SHA of the build, or `'dev'`. */
export const gitSha: string = __GIT_SHA__

/** e.g. `v0.1.0 · 2026-12-05 abc1234` */
export const versionLabel = `v${appVersion} · ${buildTime.slice(0, 10)} ${gitSha}`
