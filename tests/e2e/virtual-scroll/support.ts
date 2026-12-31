import { type Locator, test as base, expect } from '@playwright/test'

import { type RowSample, sampleRows } from './geometry'
import type { ChannelFixture } from './harness'

declare global {
  interface Window {
    virtualScrollErrors: string[]
  }
}

export const test = base.extend<{
  load: (fixture?: ChannelFixture) => Promise<Locator>
}>({
  page: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on('pageerror', error => errors.push(error.message))

      await page.addInitScript(() => {
        window.virtualScrollErrors = []

        window.addEventListener('error', event => {
          if (event.message) window.virtualScrollErrors.push(event.message)
        })
      })

      page.on('response', response => {
        if (
          response.status() === 501 &&
          new URL(response.url()).pathname.startsWith('/api/v3/')
        ) {
          errors.push(
            `Unexpected API request: ${response.request().method()} ${response.url()}`
          )
        }
      })

      await page.goto('./')
      await page.waitForFunction(() => !!window.virtualScrollHarness)
      await page.evaluate(() => window.virtualScrollHarness.ready)

      await use(page)

      expect(errors).toEqual([])
      expect(await page.evaluate(() => window.virtualScrollErrors)).toEqual([])
    },
    { scope: 'test', timeout: 60_000 }
  ],

  load: async ({ page }, use) => {
    await use(async (fixture = {}) => {
      await page.evaluate(
        fixture => window.virtualScrollHarness.load(fixture),
        fixture
      )

      const view = fixture.view ?? 'channels'
      const navigation = page.getByTestId('navigation-content')
      const scroller = {
        channels: navigation.getByRole('region', { name: 'チャンネル一覧' }),
        home: navigation.locator(':scope > *'),
        tree: page.getByTestId('tree-scroll')
      }[view]

      await expect(scroller.locator('[data-key]').first()).toBeVisible()

      if (view !== 'home') {
        await expect
          .poll(async () => {
            const sample = await scroller.evaluate(sampleRows)
            return Math.max(...sample.frames.map(frame => frame.gap))
          })
          .toBeLessThanOrEqual(1.5)
      }

      return scroller
    })
  }
})

export { expect }

export const row = (scroller: Locator, key: string) =>
  scroller.locator(`[data-key="${key}"]`)

export const expectCovered = (sample: RowSample) => {
  expect(sample.frames.length).toBeGreaterThan(0)

  const gap = Math.max(...sample.frames.map(frame => frame.gap))
  const gapFrame = sample.frames.find(frame => frame.gap === gap)

  expect(
    gap,
    `uncovered viewport height at ${gapFrame?.time.toFixed(1)} ms (scrollTop: ${gapFrame?.scrollTop}, animation: ${gapFrame?.animation ?? 'none'})`
  ).toBeLessThanOrEqual(1.5)

  expect(
    Math.max(...sample.frames.map(frame => frame.overlap)),
    'overlapping rows'
  ).toBeLessThanOrEqual(1.5)

  expect(
    Math.max(...sample.frames.map(frame => frame.rows.length)),
    'rendered rows must stay bounded'
  ).toBeLessThan(100)
}

export const scrollAndCheckCoverage = async (
  scroller: Locator,
  scrollTo: number,
  scrollDuration = 400
) => {
  const sample = await scroller.evaluate(sampleRows, {
    scrollTo,
    scrollDuration,
    duration: scrollDuration + 450
  })

  expectCovered(sample)
}
