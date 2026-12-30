import type { Locator, Page } from '@playwright/test'

import { expect, test } from '../support'

const row = (page: Page, id: number) =>
  page.locator(`[data-message-id="${id}"]`)
const top = (element: Locator) =>
  element.evaluate(el => el.getBoundingClientRect().top)
const gap = (element: Locator) =>
  element.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop)
const settle = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>(resolve => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
        )
      })
  )

test('最新を追従し、長い投稿の末尾まで表示する', async ({ page }) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(1, 1000))
  const scroll = page.getByTestId('messages-scroll')
  await expect(row(page, 1000)).toBeInViewport()
  await expect.poll(() => gap(scroll)).toBeLessThanOrEqual(1)
  await expect(page.locator('[data-message-id]')).toHaveCount(1000)

  await page.evaluate(() => window.virtualScrollHarness.setMessages(1, 1001))
  await expect(row(page, 1001)).toBeInViewport()
  await row(page, 1001)
    .locator('div')
    .evaluate(el => {
      el.style.minHeight = '1200px'
    })
  await settle(page)
  await expect.poll(() => gap(scroll)).toBeLessThanOrEqual(1)
  await scroll.evaluate(el => {
    el.scrollTop -= 200
  })
  await settle(page)
  expect(await gap(scroll)).toBe(200)
  await scroll.evaluate(el => {
    el.scrollTop = el.scrollHeight
  })
  await expect.poll(() => gap(scroll)).toBeLessThanOrEqual(1)
})

test('先頭への追加、画面上下の行の高さ変更、新着で閲覧位置を保つ', async ({
  page
}) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(101, 20))
  const scroll = page.getByTestId('messages-scroll')
  await expect(row(page, 120)).toBeInViewport()
  await scroll.evaluate(el => {
    el.scrollTop = 180
  })
  await expect(row(page, 103)).toBeInViewport()
  await settle(page)
  // 103 の上端が画面外に少し隠れた状態で、本文の位置を比較する。
  const anchor = await top(row(page, 103))
  await page.evaluate(() => window.virtualScrollHarness.setMessages(1, 120))
  await settle(page)
  const check = async () => {
    await expect(row(page, 103)).toBeInViewport()
    await expect
      .poll(async () => Math.abs((await top(row(page, 103))) - anchor))
      .toBeLessThanOrEqual(1)
  }
  await check()

  for (const id of [102, 112]) {
    await row(page, id)
      .locator('div')
      .evaluate(el => {
        el.style.minHeight = '230px'
      })
    await settle(page)
    await check()
  }

  await page.evaluate(() => {
    for (const id of [102, 103, 104, 112]) {
      const content = document.querySelector<HTMLElement>(
        `[data-message-id="${id}"] > div`
      )
      if (!content) throw new Error('missing message')
      content.style.minHeight = '260px'
    }
  })
  await settle(page)
  await check()

  await page.evaluate(() => window.virtualScrollHarness.setMessages(1, 121))
  await settle(page)
  await check()
})

test('過去ログを遡り始めても旧先頭が見える間は追加行の遅延描画を補正する', async ({
  page
}) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(101, 30))
  const scroll = page.getByTestId('messages-scroll')
  const first = row(page, 101)
  await expect(row(page, 130)).toBeInViewport()
  await scroll.evaluate(el => {
    el.scrollTop = 0
  })
  await expect(first).toBeInViewport()
  await page.evaluate(() => window.virtualScrollHarness.setMessages(71, 60))
  await settle(page)
  await scroll.evaluate(el => {
    el.scrollTop -= 240
  })
  await settle(page)

  const before = await top(first)
  await page.evaluate(() => window.virtualScrollHarness.setMessages(71, 61))

  for (const id of [99, 100]) {
    await row(page, id)
      .locator('div')
      .evaluate(el => {
        el.style.minHeight = '300px'
      })
  }

  await settle(page)
  expect(Math.abs((await top(first)) - before)).toBeLessThanOrEqual(1)

  await scroll.evaluate(el => {
    el.scrollTop -= 940
  })
  await settle(page)
  await expect(first).not.toBeInViewport()
  const visible = row(page, 94)
  await expect(visible).toBeInViewport()
  const position = await top(visible)
  await visible.locator('div').evaluate(el => {
    el.style.minHeight = '300px'
  })
  await settle(page)
  expect(Math.abs((await top(visible)) - position)).toBeLessThanOrEqual(1)
})

test('ジャンプ先より前の行が遅れて伸びても、操作を始めるまで移動先の位置を保つ', async ({
  page
}) => {
  await page.evaluate(() =>
    window.virtualScrollHarness.loadMessages(71, 60, '100')
  )
  const scroll = page.getByTestId('messages-scroll')
  const entry = row(page, 100)
  const previous = row(page, 99)
  await expect(entry).toBeInViewport()
  await expect(previous).toBeInViewport()
  await settle(page)

  const before = await top(entry)
  await previous.locator('div').evaluate(el => {
    el.style.minHeight = '300px'
  })
  await settle(page)
  expect(Math.abs((await top(entry)) - before)).toBeLessThanOrEqual(1)

  await scroll.evaluate(async el => {
    const moved = new Promise(resolve =>
      el.addEventListener('scroll', resolve, { once: true })
    )
    el.scrollTop -= 180
    await moved
  })
  await settle(page)
  expect(Math.abs((await top(entry)) - before - 180)).toBeLessThanOrEqual(1)

  const position = await top(previous)
  await previous.locator('div').evaluate(el => {
    el.style.minHeight = '420px'
  })
  await settle(page)
  expect(Math.abs((await top(previous)) - position)).toBeLessThanOrEqual(1)
})

test('末尾付近にジャンプした後に下の投稿が伸びても末尾へ追従しない', async ({
  page
}) => {
  await page.evaluate(() =>
    window.virtualScrollHarness.loadMessages(71, 31, '100')
  )
  const entry = row(page, 100)
  await expect(entry).toBeInViewport()
  await settle(page)
  const before = await top(entry)

  await row(page, 101)
    .locator('div')
    .evaluate(el => {
      el.style.minHeight = '360px'
    })
  await settle(page)
  expect(Math.abs((await top(entry)) - before)).toBeLessThanOrEqual(1)
})

test('メッセージへの移動とスクロールできない場合の先読み', async ({ page }) => {
  await page.evaluate(() =>
    window.virtualScrollHarness.loadMessages(1, 1000, '500')
  )
  await expect(row(page, 500)).toBeInViewport()
  await settle(page)
  const scroll = page.getByTestId('messages-scroll')
  const target = await scroll.evaluate(
    el => el.getBoundingClientRect().top + el.clientHeight / 3
  )
  await expect
    .poll(async () => Math.abs((await top(row(page, 500))) - target))
    .toBeLessThanOrEqual(1)
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(1, 2))
  await expect(row(page, 1).locator('div')).toHaveAttribute(
    'data-loads',
    /^[1-9]/
  )
})

test('画面の高さが変わっても追従し、編集中の行を画面外で保持する', async ({
  page
}) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(1, 100))
  const scroll = page.getByTestId('messages-scroll')
  await expect(row(page, 100)).toBeInViewport()
  await page.evaluate(() => window.virtualScrollHarness.setRetainedId('100'))
  await scroll.evaluate(el => {
    el.style.height = '240px'
  })
  await settle(page)
  await expect.poll(() => gap(scroll)).toBeLessThanOrEqual(1)
  await scroll.evaluate(el => {
    el.scrollTop = 0
  })
  await expect(row(page, 1)).toBeInViewport()
  const editing = await row(page, 100).elementHandle()
  await page.evaluate(() => window.virtualScrollHarness.setMessages(1, 70))
  await expect(row(page, 100)).toBeAttached()
  await expect(row(page, 100)).toBeHidden()
  await page.evaluate(() => window.virtualScrollHarness.setMessages(1, 100))
  expect(
    await row(page, 100).evaluate((el, original) => el === original, editing)
  ).toBe(true)

  await page.evaluate(() => window.virtualScrollHarness.setRetainedId())
  await expect(row(page, 100)).toBeAttached()

  await page.evaluate(() => window.virtualScrollHarness.setMessages(1, 70))
  await expect(row(page, 100)).not.toBeAttached()
})

test('保持件数が同じまま前後のページを入れ替えても閲覧位置を保つ', async ({
  page
}) => {
  await page.evaluate(() =>
    window.virtualScrollHarness.loadMessages(31, 90, '64')
  )
  const anchor = row(page, 64)
  await expect(anchor).toBeInViewport()
  await settle(page)
  const before = await top(anchor)

  for (const start of [1, 31, 1, 31]) {
    await page.evaluate(
      start => window.virtualScrollHarness.setMessages(start, 90),
      start
    )
    await settle(page)
    await expect(anchor).toBeInViewport()
    await expect
      .poll(async () => Math.abs((await top(anchor)) - before))
      .toBeLessThanOrEqual(1)
  }
})

test('上スクロール中に履歴が届いても直前の移動量を保つ', async ({ page }) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(101, 30))
  const scroll = page.getByTestId('messages-scroll')
  await expect(row(page, 130)).toBeInViewport()
  await settle(page)

  const error = await scroll.evaluate(async el => {
    el.scrollTop = 300
    await new Promise(requestAnimationFrame)
    const anchor = el.querySelector('[data-message-id="106"]')
    if (!anchor) throw new Error('missing anchor')

    el.scrollTop -= 48
    const expected = anchor.getBoundingClientRect().top
    await window.virtualScrollHarness.setMessages(71, 60)
    await new Promise(requestAnimationFrame)

    return Math.abs(anchor.getBoundingClientRect().top - expected)
  })

  expect(error).toBeLessThanOrEqual(1)
})

test('末尾から遡り始めたときは表示位置を保ち、新着追従を操作終了まで保留する', async ({
  page
}) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(1, 100))
  const scroll = page.getByTestId('messages-scroll')
  await expect(row(page, 100)).toBeInViewport()
  await settle(page)

  const movement = await scroll.evaluate(async el => {
    el.scrollTop -= 24
    await new Promise(requestAnimationFrame)

    const anchor = el.querySelector('[data-message-id="99"]')
    if (!anchor) throw new Error('missing anchor')

    const start = anchor.getBoundingClientRect().top
    const above = el.querySelector<HTMLElement>('[data-message-id] > div')
    if (!above) throw new Error('missing overscan row')

    await new Promise<void>(resolve => {
      const observer = new ResizeObserver(() => {
        observer.disconnect()
        // 次の投稿追加が同じ ResizeObserver の通知中に走るのを避ける。
        setTimeout(resolve, 0)
      })

      observer.observe(above)
      above.style.minHeight = '120px'
    })

    const afterResize = anchor.getBoundingClientRect().top - start

    await window.virtualScrollHarness.setMessages(1, 101)

    return {
      afterResize,
      afterAppend: anchor.getBoundingClientRect().top - start
    }
  })

  expect(movement).toEqual({ afterResize: 0, afterAppend: 0 })
  await expect.poll(() => gap(scroll)).toBeLessThanOrEqual(1)
})

test('行高の補正で上方向のスムーズスクロールが途中で止まらない', async ({
  page
}) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(1, 100))
  const scroll = page.getByTestId('messages-scroll')
  await expect(row(page, 100)).toBeInViewport()
  await settle(page)

  await scroll.evaluate(el => {
    el.scrollTo({ top: 0, behavior: 'smooth' })
  })

  await expect(row(page, 1)).toBeInViewport()
  await expect
    .poll(() => scroll.evaluate(el => el.scrollTop))
    .toBeLessThanOrEqual(1)
})

test('画面上の長い投稿が次の行に重なるフレームを作らない', async ({ page }) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(101, 20))
  const scroll = page.getByTestId('messages-scroll')
  await expect(row(page, 120)).toBeInViewport()
  await scroll.evaluate(el => {
    el.scrollTop = 180
  })
  await settle(page)

  const overlap = await row(page, 102).evaluate(async el => {
    const content = el.querySelector('div')
    const next = el.nextElementSibling
    if (!content || !next) throw new Error('missing rows')

    await new Promise(requestAnimationFrame)
    content.style.minHeight = '640px'
    await new Promise(requestAnimationFrame)

    return el.getBoundingClientRect().bottom - next.getBoundingClientRect().top
  })

  expect(Math.abs(overlap)).toBeLessThanOrEqual(1)
})

test('画面上端で一部だけ見えている投稿を削除しても次の投稿の位置を保つ', async ({
  page
}) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(1, 100))
  const scroll = page.getByTestId('messages-scroll')
  await expect(row(page, 100)).toBeInViewport()
  await scroll.evaluate(el => {
    el.scrollTop = 800
  })
  await settle(page)

  const first = await scroll.evaluate(el => {
    const y = el.getBoundingClientRect().top + 1
    return Array.from(el.querySelectorAll('[data-message-id]'))
      .find(row => row.getBoundingClientRect().bottom > y)
      ?.getAttribute('data-message-id')
  })
  if (!first) throw new Error('Missing first visible message')
  const next = row(page, Number(first) + 1)
  const before = await top(next)
  await page.evaluate(
    id => window.virtualScrollHarness.deleteMessage(id),
    first
  )
  await settle(page)
  expect(Math.abs((await top(next)) - before)).toBeLessThanOrEqual(1)
})

test('非表示中に先頭の投稿が消えても再表示時に同じ投稿を同じ位置に戻す', async ({
  page
}) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(1, 100))
  const scroll = page.getByTestId('messages-scroll')
  await expect(row(page, 100)).toBeInViewport()
  await scroll.evaluate(el => {
    el.scrollTop = 320
  })
  await settle(page)
  const message = row(page, 6)
  await expect(message).toBeInViewport()
  const before = await top(message)

  await page.evaluate(async () => {
    const harness = window.virtualScrollHarness
    await harness.setMessagesActive(false)
    await harness.deleteMessage('1')
    await harness.setMessagesActive(true)
  })
  await settle(page)
  expect(Math.abs((await top(message)) - before)).toBeLessThanOrEqual(1)
})

test('履歴の追加直後に元の先頭を越えてスクロールできる', async ({ page }) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(101, 30))
  const scroll = page.getByTestId('messages-scroll')
  await expect(row(page, 130)).toBeInViewport()
  await settle(page)

  const movement = await scroll.evaluate(async el => {
    el.scrollTop = 300
    await new Promise(requestAnimationFrame)

    const anchor = el.querySelector('[data-message-id="106"]')
    if (!anchor) throw new Error('missing anchor')

    const before = anchor.getBoundingClientRect().top

    await window.virtualScrollHarness.setMessages(71, 60)
    await new Promise(requestAnimationFrame)

    el.scrollTop -= 480
    await new Promise(requestAnimationFrame)

    return anchor.getBoundingClientRect().top - before
  })

  expect(movement).toBeCloseTo(480, 0)
})

test('スクロールイベントより先に新着が届いても遡れる', async ({ page }) => {
  await page.evaluate(() => window.virtualScrollHarness.loadMessages(1, 100))
  const scroll = page.getByTestId('messages-scroll')
  await expect(row(page, 100)).toBeInViewport()
  await settle(page)

  const movement = await scroll.evaluate(async el => {
    const before = el.scrollTop

    el.scrollTop -= 180
    await window.virtualScrollHarness.setMessages(1, 101)
    await new Promise(requestAnimationFrame)

    return before - el.scrollTop
  })

  expect(movement).toBeCloseTo(180, 0)
})
