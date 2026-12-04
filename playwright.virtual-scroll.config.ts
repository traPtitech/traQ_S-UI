import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://127.0.0.1:4175/tests/e2e/virtual-scroll/'
const viteConfig = 'tests/e2e/virtual-scroll/vite.config.ts'
const ci = Boolean(process.env['CI'])
const ciFirefoxWorkers = process.platform === 'darwin' ? 2 : 3
const prebuild = process.env['VIRTUAL_SCROLL_E2E_PREBUILD'] === 'true'

export default defineConfig({
  testDir: './tests/e2e/virtual-scroll/specs',
  fullyParallel: true,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  workers: 2,
  timeout: 30_000,
  expect: { timeout: 10_000 },

  reporter: [
    ['list'],
    ['html', { outputFolder: 'tests/e2e/report/virtual-scroll', open: 'never' }]
  ],

  outputDir: 'tests/e2e/results/virtual-scroll',

  use: {
    baseURL,
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },

  webServer: {
    command: prebuild
      ? `npx vite build --config ${viteConfig} && npx vite preview --config ${viteConfig}`
      : `npx vite --config ${viteConfig}`,
    url: baseURL,
    timeout: 120_000
  },

  projects: [
    // Start Firefox early so its worker limit leaves room to run other engines alongside it.
    {
      name: 'firefox',
      workers: ci ? ciFirefoxWorkers : 1,
      use: devices['Desktop Firefox'],
      grepInvert: /@touch/
    },

    { name: 'chromium', use: devices['Desktop Chrome'], grepInvert: /@touch/ },
    { name: 'webkit', use: devices['Desktop Safari'], grepInvert: /@touch/ },
    { name: 'mobile-chromium', use: devices['Pixel 7'] },

    {
      name: 'mobile-webkit',
      use: devices['iPhone 13'],
      grepInvert: /@chromium/
    },

    {
      name: 'tablet-webkit',
      use: devices['iPad Pro 11'],
      grepInvert: /@chromium/
    }
  ]
})
