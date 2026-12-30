import type { Locator } from '@playwright/test'

import { childId, trailingId } from '../data'
import { sampleRows } from '../geometry'
import { expect, expectCovered, row, test } from '../support'

const checkTreeAnimation = async (
  scroller: Locator,
  direction: 'expand' | 'collapse',
  scrollTo?: number
) => {
  await expect(row(scroller, '/branch').getByRole('button')).toBeInViewport()

  const sample = await scroller.evaluate(sampleRows, {
    animation: { direction, toggleSelector: '[data-key="/branch"] button' },
    scrollTo
  })

  const animatedFrames = sample.frames.filter(
    frame => frame.animation === direction
  )

  expect(
    animatedFrames.length,
    `sampled the running ${direction} animation`
  ).toBeGreaterThan(0)

  if (scrollTo !== undefined) {
    expect(
      animatedFrames.some(frame => Math.abs(frame.scrollTop - scrollTo) <= 1),
      `sampled the scroll during the ${direction} animation`
    ).toBe(true)
  }

  expectCovered(sample)
}

for (const topics of [false, true]) {
  test(`先頭で展開したツリーを折りたたみながらスクロールしても表示領域が行で埋まる (トピック表示: ${topics})`, async ({
    load
  }) => {
    const scroller = await load({ view: 'tree', scenario: 'tree', topics })

    await checkTreeAnimation(scroller, 'expand')

    await expect(row(scroller, `/branch/${childId(0)}`)).toBeVisible()

    await expect(row(scroller, '/branch').getByRole('link')).toHaveAttribute(
      'aria-expanded',
      'true'
    )

    await checkTreeAnimation(scroller, 'collapse', 5000)

    await expect(scroller.locator('[data-key^="/branch/"]')).toHaveCount(0)

    await expect(
      scroller.locator('[data-key^="/trailing-"]').first()
    ).toBeVisible()
  })

  test(`大きなツリーを展開しながらスクロールしても表示領域が行で埋まる (トピック表示: ${topics})`, async ({
    load
  }) => {
    const scroller = await load({ view: 'tree', scenario: 'tree', topics })

    await checkTreeAnimation(scroller, 'expand', 8000)
  })
}

test('小数の高さのトピックがあっても開閉する行より上は動かない', async ({
  page,
  load
}) => {
  await page.addStyleTag({
    content: 'div:has(> .markdown-inline-body) { padding-bottom: 0.25px; }'
  })

  const scroller = await load({
    view: 'tree',
    scenario: 'tree',
    count: 4,
    leadingCount: 4
  })

  const keys = ['/leading-0002', '/branch']
  const { frames: before } = await scroller.evaluate(sampleRows)

  for (const direction of ['expand', 'collapse'] as const) {
    const { frames } = await scroller.evaluate(sampleRows, {
      animation: { direction, toggleSelector: '[data-key="/branch"] button' }
    })

    expect(frames.some(frame => frame.animation === direction)).toBe(true)

    for (const key of keys) {
      const initialRow = before[0]?.rows.find(row => row.key === key)
      if (!initialRow) throw new Error(`Initial row not found: ${key}`)

      for (const frame of frames) {
        const row = frame.rows.find(row => row.key === key)
        expect(row?.rawTop).toBeCloseTo(initialRow.rawTop, 1)
      }
    }
  }
})

test('一覧の途中でツリーを開閉しても親行の表示位置を保つ', async ({ load }) => {
  const leadingCount = 70
  const scroller = await load({
    scenario: 'tree',
    leadingCount,
    count: 17,
    topics: false
  })

  const parent = row(scroller, '/branch')

  await scroller.evaluate((el, index) => {
    el.scrollTop = index * 36 - el.clientHeight / 2
  }, leadingCount)

  await expect(parent.getByRole('button')).toBeInViewport()
  const initialTop = await parent.evaluate(el => el.getBoundingClientRect().top)
  const initialOffset = await scroller.evaluate(el => el.scrollTop)

  for (const direction of ['expand', 'collapse'] as const) {
    await checkTreeAnimation(scroller, direction)

    expect(await scroller.evaluate(el => el.scrollTop)).toBe(initialOffset)
    expect(await parent.evaluate(el => el.getBoundingClientRect().top)).toBe(
      initialTop
    )
  }
})

test('一覧末尾付近で展開してもスクロール位置と後続のトピック行の高さを保つ', async ({
  load
}) => {
  const scroller = await load({
    view: 'tree',
    scenario: 'tree',
    count: 1,
    leadingCount: 8,
    trailingCount: 7
  })

  const tailKey = `/${trailingId(3)}`
  const tail = row(scroller, tailKey)

  await expect(tail.locator('.markdown-inline-body')).not.toBeEmpty()

  const before = await scroller.evaluate(async element => {
    for (let frame = 0; frame < 4; frame++) {
      element.scrollTop = element.scrollHeight
      await new Promise(requestAnimationFrame)
    }

    return element.scrollTop
  })

  expect(before).toBeGreaterThan(0)
  await expect(row(scroller, '/branch').getByRole('button')).toBeInViewport()

  const initialHeight = await tail.evaluate(
    element => element.getBoundingClientRect().height
  )

  expect(initialHeight).toBeGreaterThan(40)

  const { frames } = await scroller.evaluate(sampleRows, {
    animation: {
      direction: 'expand' as const,
      toggleSelector: '[data-key="/branch"] button'
    }
  })

  expect(frames.some(frame => frame.animation === 'expand')).toBe(true)

  for (const frame of frames) {
    const trailingRow = frame.rows.find(row => row.key === tailKey)
    expect(trailingRow).toBeDefined()
    expect(
      Math.abs(
        (trailingRow?.bottom ?? 0) - (trailingRow?.top ?? 0) - initialHeight
      )
    ).toBeLessThanOrEqual(1)
    expect(Math.abs(frame.scrollTop - before)).toBeLessThanOrEqual(1)
  }
})

test('素早く連続して開閉しても各行が過不足なく表示される', async ({ load }) => {
  const scroller = await load({ view: 'tree', scenario: 'tree', topics: false })
  const toggle = row(scroller, '/branch').getByRole('button')
  const sampling = scroller.evaluate(sampleRows, { duration: 1000 })
  await toggle.focus()

  for (let i = 0; i < 4; i++) await toggle.press('Enter')

  await expect(row(scroller, '/branch').getByRole('link')).toHaveAttribute(
    'aria-expanded',
    'false'
  )

  expectCovered(await sampling)
  await expect(scroller.locator('[data-key^="/branch/"]')).toHaveCount(0)
  await expect(row(scroller, `/${trailingId(0)}`)).toBeVisible()
})

test('子チャンネルを個別に展開し、検索結果に重複して現れるチャンネルを区別する', async ({
  load,
  page
}) => {
  const scroller = await load({ scenario: 'tree', topics: false, count: 3 })
  await page.getByRole('textbox').fill('child')

  const child = row(scroller, `/${childId(0)}`)
  await child.getByRole('button').click()

  const nested = row(scroller, `/${childId(0)}/grandchild`)
  const matched = row(scroller, '/grandchild')
  await expect(nested).toBeVisible()
  await expect(matched).toBeVisible()
  await expect(nested.getByRole('link')).toHaveAttribute('href', /grandchild/)
  await expect(matched.getByRole('link')).toHaveAttribute('href', /grandchild/)
  expectCovered(await scroller.evaluate(sampleRows, { duration: 250 }))
})
