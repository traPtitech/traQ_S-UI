// vite.config.tsのdefineで定義されているもの

declare const __VERSION__: string
declare const __COMMIT_HASH__: string | null
declare const __BUILD_TIME__: string | null
declare const __LICENSES_URL__: string | null
declare const __DEV_SERVER__: string

export const VERSION = __VERSION__
export const COMMIT_HASH = __COMMIT_HASH__
export const BUILD_TIME = __BUILD_TIME__
export const LICENSES_URL = __LICENSES_URL__
export const DEV_SERVER = __DEV_SERVER__
