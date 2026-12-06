/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/react" />

/** `version` from web/package.json (injected by Vite `define`). */
declare const __APP_VERSION__: string
/** ISO timestamp of the build. */
declare const __BUILD_TIME__: string
/** Short git commit SHA of the build (`GITHUB_SHA` in CI), or `'dev'`. */
declare const __GIT_SHA__: string

interface ImportMetaEnv {
  /** Backend origin, e.g. `https://example.web.app`. Empty = same origin (`/api/**`). */
  readonly VITE_API_BASE?: string
  /** `'1'` = use the offline demo API instead of the backend. */
  readonly VITE_DEMO?: string
  /** Optional git SHA override reported with feedback (defaults to `__GIT_SHA__`). */
  readonly VITE_GIT_SHA?: string
  /** Firebase web app config for Google Analytics (all four needed; missing = Analytics off). */
  readonly VITE_FIREBASE_API_KEY?: string
  readonly VITE_FIREBASE_PROJECT_ID?: string
  readonly VITE_FIREBASE_APP_ID?: string
  readonly VITE_FIREBASE_MEASUREMENT_ID?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
