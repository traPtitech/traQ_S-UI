/// <reference types="vitest" />
import * as path from 'path'
import fs from 'fs'
import { Agent as HttpsAgent } from 'https'

import VuePlugin from '@vitejs/plugin-vue'
import brotli from 'rollup-plugin-brotli'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import svgLoader from 'vite-svg-loader'

import {
  dependencyLicenses,
  licenseDirectory
} from './build/dependency-licenses.ts'
import { resolveBuildVersion } from './build/version.ts'
import { DEV_SERVER_PROXY_HOST } from './dev.config'
import packageJson from './package.json'
import { getBackendOrigin } from './tests/e2e/config'
import webManifest from './webmanifest'

const keepAliveAgent = new HttpsAgent({ keepAlive: true })

const localhostCerts =
  fs.existsSync('.certs/localhost.crt') && fs.existsSync('.certs/localhost.key')
    ? {
        https: {
          key: fs.readFileSync('.certs/localhost.key'),
          cert: fs.readFileSync('.certs/localhost.crt')
        }
      }
    : {}

export const createViteConfig = (proxyTarget: string) =>
  defineConfig(({ command, mode }) => {
    const proxyAgent =
      new URL(proxyTarget).protocol === 'https:' ? keepAliveAgent : undefined
    const buildVersion = resolveBuildVersion({
      packageVersion: packageJson.version,
      mode,
      command
    })

    return {
      resolve: {
        alias: {
          '/@': path.resolve(__dirname, 'src')
        }
      },
      server: {
        port: 8080,
        proxy: {
          '/api/v3': {
            target: proxyTarget,
            changeOrigin: true,
            ws: true,
            agent: proxyAgent
          },
          '/api/auth': {
            target: proxyTarget,
            changeOrigin: true,
            ws: true,
            agent: proxyAgent
          }
        },
        ...(mode === 'e2e' ? {} : localhostCerts)
      },
      preview: {
        ...(mode === 'e2e'
          ? {
              proxy: {
                '/api/v3': {
                  target: getBackendOrigin(),
                  changeOrigin: true,
                  ws: true
                },
                '/api/auth': {
                  target: getBackendOrigin(),
                  changeOrigin: true,
                  ws: true
                }
              }
            }
          : {})
      },
      build: {
        rollupOptions: {
          output: {
            manualChunks(id) {
              if (id.includes('node_modules/katex')) return 'katex'
              if (['@traptitech/traq/', 'axios'].some(t => id.includes(t))) {
                return 'apis'
              }
              const hljsLangs = 'node_modules/highlight.js/lib/languages/'
              const hljsLangIndex = id.indexOf(hljsLangs)
              if (id.includes(hljsLangs)) {
                // hljsは適当に三つに分割する
                const firstLetter = id[hljsLangIndex + hljsLangs.length]
                if (firstLetter !== undefined) {
                  if (firstLetter < 'i') {
                    return 'hljs'
                  }
                  if (firstLetter < 'r') {
                    return 'hljs2'
                  }
                  return 'hljs3'
                }
              }
            }
          }
        }
      },
      css: {
        preprocessorOptions: {
          scss: {
            api: 'modern-compiler',
            additionalData: `
            @use "sass:math";
            @use "/@/styles/common.scss" as *;
          `,
            charset: false
          }
        },
        devSourcemap: true
      },
      // /@/lib/define.tsを参照
      define: {
        __VERSION__: JSON.stringify(buildVersion.version),
        __COMMIT_HASH__: JSON.stringify(buildVersion.commitHash),
        __BUILD_TIME__: JSON.stringify(buildVersion.buildTime),
        __LICENSES_URL__: JSON.stringify(
          command === 'build'
            ? `/${licenseDirectory(packageJson.version)}/index.html`
            : null
        ),
        __DEV_SERVER__: JSON.stringify(
          mode === 'development' ? proxyTarget : ''
        )
      },
      json: {
        stringify: true
      },
      plugins: [
        dependencyLicenses(packageJson.version, 'application'),
        VitePWA({
          strategies: 'injectManifest',
          manifest: webManifest,
          injectRegister: null,
          srcDir: 'src',
          filename: 'sw.ts',
          includeAssets: ['fonts/*.woff2'],
          injectManifest: {
            maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
            buildPlugins: {
              vite: [dependencyLicenses(packageJson.version, 'service-worker')]
            },
            // ライセンス文書は同じバージョンの再ビルドでも更新される。
            dontCacheBustURLsMatching: /^assets\/(?!licenses\/)/,
            globIgnores: ['**/node_modules/**/*', 'config.js'],
            globPatterns: [
              '**/*.{js,css,html,wasm}',
              '**/assets/**/*.svg',
              'assets/licenses/**/*.txt'
            ]
          }
        }),
        VuePlugin(),
        svgLoader({
          defaultImport: 'component',
          svgoConfig: {
            plugins: [
              {
                name: 'preset-default',
                params: {
                  overrides: {
                    removeViewBox: false,
                    convertColors: {
                      currentColor: true
                    }
                  }
                }
              },
              'removeDimensions'
            ]
          }
        }),
        brotli()
      ],
      test: {
        env: {
          TZ: 'UTC'
        },
        include: ['tests/unit/**/*.spec.ts'],
        globals: true,
        setupFiles: [
          'tests/unit/setup.ts',
          'tests/unit/expectExtends.ts',
          'fake-indexeddb/auto'
        ],
        environment: 'jsdom',
        reporters:
          process.env['GITHUB_ACTIONS'] === 'true'
            ? ['default', 'github-actions']
            : 'default',
        coverage: {
          reporter: ['text', 'lcov']
        }
      }
    }
  })

export default createViteConfig(DEV_SERVER_PROXY_HOST)
