import { fileURLToPath } from 'node:url'

import { defineConfig, mergeConfig } from 'vite'

import componentConfig from '../../../.storybook/vite.config.ts'
import { mockApiPlugin } from './mockApi.ts'

const entry = 'tests/e2e/virtual-scroll/index.html'
const localServer = { host: '127.0.0.1', port: 4175, strictPort: true }

export default mergeConfig(
  componentConfig,
  defineConfig({
    root: fileURLToPath(new URL('../../../', import.meta.url)),
    input: entry,

    resolve: {
      alias: [
        {
          find: '/@/composables/qall/useLiveKitSDK',
          replacement: fileURLToPath(new URL('./audio.ts', import.meta.url))
        },

        {
          find: '/@/store/app/tts',
          replacement: fileURLToPath(new URL('./audio.ts', import.meta.url))
        }
      ]
    },

    plugins: [mockApiPlugin],

    cacheDir: 'node_modules/.vite-virtual-scroll',
    publicDir: fileURLToPath(new URL('../../../public', import.meta.url)),

    build: {
      outDir: 'node_modules/.cache/virtual-scroll-e2e',
      reportCompressedSize: false
    },

    server: localServer,
    preview: localServer
  })
)
