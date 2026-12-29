import { fileURLToPath } from 'node:url'

import VuePlugin from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

import { createSvgLoader } from '../build/svg-loader.ts'
import packageJson from '../package.json' with { type: 'json' }

export default defineConfig({
  resolve: {
    alias: {
      '/@': fileURLToPath(new URL('../src', import.meta.url))
    }
  },
  css: {
    preprocessorOptions: {
      scss: {
        additionalData: `
          @use "sass:math";
          @use "/@/styles/common.scss" as *;
        `,
        charset: false
      }
    }
  },
  define: {
    __VERSION__: JSON.stringify(packageJson.version),
    __COMMIT_HASH__: JSON.stringify(null),
    __BUILD_TIME__: JSON.stringify(null),
    __LICENSES_URL__: JSON.stringify(null),
    __DEV_SERVER__: JSON.stringify('')
  },
  plugins: [VuePlugin(), createSvgLoader()]
})
