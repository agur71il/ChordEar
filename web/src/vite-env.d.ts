/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Backend origin, e.g. `https://example.web.app`. Empty = same origin (`/api/**`). */
  readonly VITE_API_BASE?: string
  /** `'1'` = use the offline demo API instead of the backend. */
  readonly VITE_DEMO?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
