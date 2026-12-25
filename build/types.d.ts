declare module 'rollup-plugin-brotli' {
  import type { Plugin } from 'vite'

  export default function brotli(options?: Record<string, unknown>): Plugin
}
