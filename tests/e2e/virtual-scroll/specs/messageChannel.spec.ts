import { expect, test } from '../support'

const message = (id: number) => {
  const createdAt = new Date(id * 1000).toISOString()
  return {
    id: String(id),
    channelId: 'test',
    userId: 'me',
    createdAt,
    updatedAt: createdAt,
    pinned: false,
    stamps: [],
    threadId: null,
    content:
      id === 30
        ? 'Message 30\n\n' + 'long text\n\n'.repeat(100)
        : 'Message ' + id
  }
}

for (const enabled of [false, true]) {
  test(
    'ready 前の新着で補完開始位置を進めず、補完中の再接続後も既読を保留する (FF=' +
      enabled +
      ')',
    async ({ page }) => {
      const first = Promise.withResolvers<void>()
      const second = Promise.withResolvers<void>()
      const cursors: (string | null)[] = []
      const reads: string[] = []
      const monitoring = () =>
        page.evaluate(() => window.virtualScrollHarness.isMonitoring())

      await page.route('**/api/v3/users/me/unread/test?until=*', route => {
        reads.push(
          new URL(route.request().url()).searchParams.get('until') ?? ''
        )
        return route.fulfill({ status: 204 })
      })
      await page.route('**/api/v3/users/me/unread', route =>
        route.fulfill({
          json: [
            {
              channelId: 'test',
              count: 1,
              oldestMessageId: '61',
              since: message(61).createdAt,
              updatedAt: message(61).createdAt,
              noticeable: false
            }
          ]
        })
      )
      await page.route('**/api/v3/channels/test/messages?*', async route => {
        const params = new URL(route.request().url()).searchParams
        const headers = { 'x-traq-more': 'false' }
        if (params.get('order') === 'desc') {
          await route.fulfill({ json: [message(60)], headers })
          return
        }

        cursors.push(params.get('since'))
        const initial = cursors.length === 1
        await (initial ? first : second).promise
        await route.fulfill({
          json: initial ? [message(61), message(62)] : [message(63)],
          headers
        })
      })

      await page.evaluate(
        enabled => window.virtualScrollHarness.loadChannel(undefined, enabled),
        enabled
      )
      await expect.poll(() => reads).toEqual(['60'])
      await page.evaluate(post => {
        const harness = window.virtualScrollHarness
        harness.signalSocketOpen()
        harness.setChannelUnread(61)
        harness.receiveMessage(post)
      }, message(62))
      expect(await monitoring()).toBe(false)
      await expect(page.getByText('Message 62')).toHaveCount(0)
      expect(cursors).toEqual([])

      await page.evaluate(() => window.virtualScrollHarness.signalSocketReady())
      await expect.poll(() => cursors).toEqual([message(60).createdAt])
      await page.evaluate(post => {
        const harness = window.virtualScrollHarness
        harness.signalSocketOpen()
        harness.receiveMessage(post)
      }, message(64))
      first.resolve()
      await expect(page.getByText('Message 61')).toBeInViewport()
      await expect(page.getByText('Message 64')).toHaveCount(0)
      expect(await monitoring()).toBe(false)
      expect(reads).toEqual(['60'])

      await page.evaluate(() => window.virtualScrollHarness.signalSocketReady())
      await expect
        .poll(() => cursors)
        .toEqual([message(60).createdAt, message(62).createdAt])
      expect(reads).toEqual(['60'])
      second.resolve()

      for (const id of [60, 61, 62, 63, 64]) {
        await expect(page.getByText('Message ' + id)).toBeInViewport()
      }
      await expect.poll(monitoring).toBe(true)
      await expect.poll(() => reads.at(-1)).toBe('64')
    }
  )

  test(
    '先読み中に届いた投稿を表示開始後に回収し、仮表示中は既読にしない (FF=' +
      enabled +
      ')',
    async ({ page }) => {
      const prefetch = Promise.withResolvers<void>()
      const latest = Promise.withResolvers<void>()
      const reads: string[] = []
      const orders: string[] = []
      const missed = { ...message(30), content: 'Message 30' }

      await page.route(
        '**/api/v3/users/me/unread/test?until=*',
        async route => {
          reads.push(
            new URL(route.request().url()).searchParams.get('until') ?? ''
          )
          await route.fulfill({ status: 204 })
        }
      )
      await page.route('**/api/v3/channels/test/messages?*', async route => {
        const first = orders.length === 0
        orders.push(
          new URL(route.request().url()).searchParams.get('order') ?? ''
        )
        await (first ? prefetch : latest).promise
        await route.fulfill({
          json: first ? [message(29)] : [missed, message(29)],
          headers: { 'x-traq-more': 'false' }
        })
      })

      await page.evaluate(() => window.virtualScrollHarness.prefetchChannel())
      await expect.poll(() => orders).toEqual(['desc'])

      await page.evaluate(
        async ({ missed, enabled }) => {
          window.virtualScrollHarness.receiveMessage(missed)
          await window.virtualScrollHarness.loadChannel(undefined, enabled)
        },
        { missed, enabled }
      )
      await expect.poll(() => orders).toEqual(['desc', 'desc'])

      prefetch.resolve()
      await expect(
        page.getByText('Message 29', { exact: true })
      ).toBeInViewport()
      expect(
        await page.evaluate(() => window.virtualScrollHarness.isMonitoring())
      ).toBe(false)
      expect(reads).toEqual([])

      await page.evaluate(
        message => window.virtualScrollHarness.receiveMessage(message),
        message(31)
      )
      await expect(page.getByText('Message 31', { exact: true })).toHaveCount(0)
      expect(reads).toEqual([])

      latest.resolve()
      await expect(
        page.getByText('Message 30', { exact: true })
      ).toBeInViewport()
      await expect(
        page.getByText('Message 31', { exact: true })
      ).toBeInViewport()
      await expect.poll(() => reads).toHaveLength(1)
      expect(['30', '31']).toContain(reads[0])
      expect(orders).toHaveLength(2)
    }
  )

  test(
    'フォーカス復帰まで既読と Monitoring を保留する (FF=' + enabled + ')',
    async ({ page }) => {
      const reads: string[] = []
      const response = Promise.withResolvers<void>()

      await page.route(
        '**/api/v3/users/me/unread/test?until=*',
        async route => {
          reads.push(
            new URL(route.request().url()).searchParams.get('until') ?? ''
          )
          await route.fulfill({ status: 204 })
        }
      )
      await page.route('**/api/v3/channels/test/messages?*', async route => {
        await response.promise
        await route.fulfill({
          json: [message(60)],
          headers: { 'x-traq-more': 'false' }
        })
      })

      await page.evaluate(async enabled => {
        await window.virtualScrollHarness.loadChannel(undefined, enabled)
        window.dispatchEvent(new Event('blur'))
      }, enabled)
      response.resolve()

      await expect(page.getByText('Message 60', { exact: true })).toBeVisible()
      expect(
        await page.evaluate(() => window.virtualScrollHarness.isMonitoring())
      ).toBe(false)
      expect(reads).toEqual([])

      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect.poll(() => reads).toEqual(['60'])
      await expect
        .poll(() =>
          page.evaluate(() => window.virtualScrollHarness.isMonitoring())
        )
        .toBe(true)
    }
  )
}

test('仮想スクロールで初回取得に失敗した後、新着で最新ページを再取得する', async ({
  page
}) => {
  const retry = Promise.withResolvers<void>()
  const orders: (string | null)[] = []
  const reads: string[] = []

  await page.route('**/api/v3/users/me/unread/test?until=*', route => {
    reads.push(new URL(route.request().url()).searchParams.get('until') ?? '')
    return route.fulfill({ status: 204 })
  })

  await page.route('**/api/v3/channels/test/messages?*', async route => {
    orders.push(new URL(route.request().url()).searchParams.get('order'))
    if (orders.length === 1) return route.fulfill({ status: 503 })

    await retry.promise
    return route.fulfill({
      json: [message(61), message(60)],
      headers: { 'x-traq-more': 'false' }
    })
  })

  await page.evaluate(() => window.virtualScrollHarness.loadChannel())
  const reload = page.getByRole('button', { name: 'メッセージを再読み込み' })
  await expect(reload).toBeVisible()

  await page.evaluate(
    post => window.virtualScrollHarness.receiveMessage(post),
    message(61)
  )
  await expect.poll(() => orders).toEqual(['desc', 'desc'])
  await page.evaluate(
    post => window.virtualScrollHarness.receiveMessage(post),
    message(62)
  )
  await expect(page.getByText('Message 62')).toHaveCount(0)
  expect(reads).toEqual([])

  retry.resolve()

  for (const id of [60, 61, 62]) {
    await expect(page.getByText('Message ' + id)).toBeInViewport()
  }

  await expect(reload).toHaveCount(0)
  await expect.poll(() => reads).toEqual(['62'])
  expect(orders).toEqual(['desc', 'desc'])
})

test('旧表示で補完が失敗しても保留した新着をきっかけに再取得し、欠けた投稿を表示してから既読にする', async ({
  page
}) => {
  const retry = Promise.withResolvers<void>()
  const cursors: (string | null)[] = []
  const reads: string[] = []

  await page.route('**/api/v3/users/me/unread/test?until=*', route => {
    reads.push(new URL(route.request().url()).searchParams.get('until') ?? '')
    return route.fulfill({ status: 204 })
  })

  await page.route('**/api/v3/channels/test/messages?*', async route => {
    const params = new URL(route.request().url()).searchParams
    const headers = { 'x-traq-more': 'false' }
    if (params.get('order') === 'desc') {
      return route.fulfill({ json: [message(60)], headers })
    }

    cursors.push(params.get('since'))
    if (cursors.length === 1) return route.fulfill({ status: 503 })

    await retry.promise
    return route.fulfill({ json: [message(61), message(62)], headers })
  })

  await page.evaluate(() =>
    window.virtualScrollHarness.loadChannel(undefined, false)
  )
  await expect.poll(() => reads).toEqual(['60'])

  await page.evaluate(post => {
    const harness = window.virtualScrollHarness
    harness.signalSocketOpen()
    harness.receiveMessage(post)
    harness.signalSocketReady()
  }, message(62))

  await expect
    .poll(() => cursors)
    .toEqual([message(60).createdAt, message(60).createdAt])
  await page.evaluate(() => window.virtualScrollHarness.setChannelUnread(61))
  await expect(page.getByText('Message 62')).toHaveCount(0)
  expect(
    await page.evaluate(() => window.virtualScrollHarness.isMonitoring())
  ).toBe(false)
  expect(reads).toEqual(['60'])

  retry.resolve()
  await expect(page.getByText('Message 61')).toBeInViewport()
  await expect(page.getByText('Message 62')).toBeInViewport()
  await expect.poll(() => reads).toEqual(['60', '62'])
})

test('旧表示の再接続後も閲覧位置を保ち、末尾では高さ変更に追従する', async ({
  page
}) => {
  await page.route('**/api/v3/users/me/unread/test?until=*', route =>
    route.fulfill({ status: 204 })
  )
  await page.route('**/api/v3/ogp?*', route =>
    route.fulfill({ json: { type: 'empty' } })
  )
  await page.route('**/api/v3/channels/test/messages?*', route => {
    const order = new URL(route.request().url()).searchParams.get('order')
    return route.fulfill({
      json:
        order === 'asc'
          ? [{ ...message(61), content: 'https://example.com/61' }]
          : Array.from({ length: 30 }, (_, i) => message(60 - i)),
      headers: { 'x-traq-more': 'false' }
    })
  })

  await page.addStyleTag({
    content: '[data-message-id] { min-height: 160px }'
  })

  await page.evaluate(() =>
    window.virtualScrollHarness.loadChannel(undefined, false)
  )
  const scroll = page.getByTestId('legacy-messages-scroll')
  const latest = scroll.locator('[data-message-id="61"]')
  const position = () =>
    scroll.evaluate(async el => {
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      return el.scrollTop
    })

  await expect(scroll.locator('[data-message-id="60"]')).toBeInViewport()
  await scroll.evaluate(el => {
    el.scrollTop = 350
  })
  expect(await position()).toBe(350)

  await page.evaluate(() => window.virtualScrollHarness.signalSocketReady())
  await expect(latest).toBeAttached()
  expect(await position()).toBe(350)

  await latest.evaluate(el => {
    el.style.minHeight = '300px'
  })
  expect(await position()).toBe(350)

  const first = scroll.locator('[data-message-id]').first()
  await first.evaluate(el => {
    el.style.minHeight = '300px'
  })
  expect(await position()).toBe(490)

  await scroll.evaluate(el => {
    el.scrollTop = el.scrollHeight
  })
  const bottom = await position()
  await latest.evaluate(el => {
    el.style.minHeight = '440px'
  })
  expect(await position()).toBe(bottom + 140)
})

test('旧表示でリンク先の上の投稿が伸びても、過去ログを追加しても閲覧位置を保つ', async ({
  page
}) => {
  const history = Promise.withResolvers<void>()
  await page.route('**/api/v3/messages/50', route =>
    route.fulfill({ json: message(50) })
  )
  await page.route('**/api/v3/channels/test/messages?*', async route => {
    const params = new URL(route.request().url()).searchParams
    const newer = params.get('order') === 'asc'
    const older = !newer && params.get('until') !== message(50).createdAt
    if (older) await history.promise

    const start = older ? 39 : 49
    await route.fulfill({
      json: Array.from({ length: 10 }, (_, i) =>
        message(newer ? 51 + i : start - i)
      ),
      headers: { 'x-traq-more': String(!older) }
    })
  })

  await page.addStyleTag({ content: '[data-message-id] { min-height: 120px }' })
  await page.evaluate(() =>
    window.virtualScrollHarness.loadChannel('50', false)
  )
  const scroll = page.getByTestId('legacy-messages-scroll')
  const entry = scroll.getByText('Message 50', { exact: true })
  await expect(entry).toBeInViewport()
  const before = await entry.evaluate(el => el.getBoundingClientRect().top)

  await scroll.locator('[data-message-id="49"]').evaluate(el => {
    el.style.minHeight = '360px'
  })
  const topAfterLayout = async (el: Element) => {
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    return el.getBoundingClientRect().top
  }

  const after = await entry.evaluate(topAfterLayout)
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1)

  const first = scroll.getByText('Message 40', { exact: true })
  await scroll.evaluate(el => {
    el.scrollTop = 0
  })
  await expect(first).toBeInViewport()
  const top = await first.evaluate(el => el.getBoundingClientRect().top)
  history.resolve()
  await expect(scroll.locator('[data-message-id="39"]')).toBeAttached()
  const afterLoad = await first.evaluate(topAfterLayout)
  expect(Math.abs(afterLoad - top)).toBeLessThanOrEqual(1)
})

test('フラグ切り替え時は表示中の実装だけが履歴を取得し、既読を重複送信しない', async ({
  page
}) => {
  const readResponse = Promise.withResolvers<void>()
  let requests = 0
  let reads = 0

  await page.route('**/api/v3/users/me/unread/test?until=*', async route => {
    reads++
    await readResponse.promise
    await route.fulfill({ status: 204 })
  })
  await page.route('**/api/v3/channels/test/messages?*', async route => {
    requests++
    await route.fulfill({
      json: [message(60)],
      headers: { 'x-traq-more': 'false' }
    })
  })

  const legacy = page.getByTestId('legacy-messages-scroll')
  const virtual = page.getByTestId('messages-scroll')

  await page.evaluate(() =>
    window.virtualScrollHarness.loadChannel(undefined, false)
  )
  await expect(legacy.getByText('Message 60')).toBeVisible()
  await expect(virtual).toHaveCount(0)
  await expect.poll(() => reads).toBe(1)
  expect(requests).toBe(1)

  await page.evaluate(() =>
    window.virtualScrollHarness.setVirtualTimeline(true)
  )
  await expect(virtual.getByText('Message 60')).toBeVisible()
  await expect(legacy).toHaveCount(0)
  expect(requests).toBe(2)

  await page.evaluate(() =>
    window.virtualScrollHarness.setVirtualTimeline(false)
  )
  await expect(legacy.getByText('Message 60')).toBeVisible()
  await expect(virtual).toHaveCount(0)
  readResponse.resolve()
  expect(requests).toBe(3)
  expect(reads).toBe(1)
})

test('再訪時は最新ページを先に表示し、照合後の末尾が見えるまで既読と Monitoring を保留する', async ({
  page
}) => {
  const refresh = Promise.withResolvers<void>()
  let requests = 0
  let reads = 0
  const monitoring = () =>
    page.evaluate(() => window.virtualScrollHarness.isMonitoring())

  await page.route('**/api/v3/users/me/unread/test?until=*', async route => {
    reads++
    await route.fulfill({ status: 204 })
  })
  await page.route('**/api/v3/channels/test/messages?*', async route => {
    requests++
    if (requests > 1) await refresh.promise

    const json =
      requests === 1
        ? [message(60), message(59)]
        : [message(61), { ...message(60), content: 'edited' }]
    await route.fulfill({ json, headers: { 'x-traq-more': 'false' } })
  })

  const open = () =>
    page.evaluate(() => window.virtualScrollHarness.loadChannel())
  const scroll = page.getByTestId('messages-scroll')
  await open()
  await expect.poll(() => reads).toBe(1)
  await expect.poll(monitoring).toBe(true)

  await page.evaluate(() => window.virtualScrollHarness.loadMessages(1, 10))
  await expect.poll(monitoring).toBe(false)
  await open()
  await expect.poll(() => requests).toBe(2)
  await expect(scroll.getByText('Message 60')).toBeInViewport()
  await expect(scroll.getByText('Message 60')).toBeVisible()
  expect(await monitoring()).toBe(false)
  expect(reads).toBe(1)

  refresh.resolve()
  await expect(scroll.getByText('Message 61')).toBeInViewport()
  await expect(scroll.getByText('edited')).toBeVisible()
  await expect(scroll.getByText('Message 59')).toHaveCount(0)
  await expect.poll(monitoring).toBe(true)
  await expect.poll(() => reads).toBe(2)
})

test('スクロール後もコードブロックの開閉を保ち、チャンネルを開き直すと初期化する', async ({
  page
}) => {
  const source = 'let x = 123;\n'.repeat(100)
  const content = `~~~text\n${source}~~~\n\n~~~js\n${source}~~~`

  await page.route('**/api/v3/users/me/unread/test?until=*', route =>
    route.fulfill({ status: 204 })
  )
  await page.route('**/api/v3/channels/test/messages?*', route =>
    route.fulfill({
      json: [
        { ...message(60), content },
        ...Array.from({ length: 29 }, (_, i) => message(59 - i))
      ],
      headers: { 'x-traq-more': 'false' }
    })
  )

  await page.evaluate(() => window.virtualScrollHarness.loadChannel())
  const scroll = page.getByTestId('messages-scroll')
  const row = scroll.locator('[data-message-id="60"]')
  const toggles = row.locator('.code-toggle')
  const first = toggles.first()
  const last = toggles.last()
  await expect(toggles).toHaveCount(2)
  await expect(last).toBeVisible()
  const controls = await toggles.evaluateAll(buttons =>
    buttons.map(
      button =>
        document.getElementById(button.getAttribute('aria-controls') ?? '') ===
        button.previousElementSibling
    )
  )
  expect(controls).toEqual([true, true])

  const copied = await row
    .locator('.code-copy')
    .last()
    .evaluate(button => {
      let clipboard = ''
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            clipboard = text
          }
        }
      })
      button
        .querySelector('svg')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      return clipboard
    })
  expect(copied).toBe(source.trimEnd())
  await expect(last).toHaveAttribute('aria-expanded', 'false')

  await row
    .locator('pre code')
    .last()
    .click({ position: { x: 10, y: 10 } })
  await expect(last).toHaveAttribute('aria-expanded', 'true')
  await expect(first).toHaveAttribute('aria-expanded', 'false')
  await expect
    .poll(() => row.evaluate(el => el.getBoundingClientRect().height))
    .toBeGreaterThan(1500)

  await scroll.evaluate(el => {
    el.scrollTop = 0
  })

  await expect(row).not.toBeInViewport()
  await expect(row).toBeAttached()

  const positions = await scroll.evaluate(async el => {
    el.scrollTop = el.scrollHeight - el.clientHeight - 580
    const positions = [el.scrollTop]

    for (let i = 0; i < 5; i++) {
      await new Promise(requestAnimationFrame)
      positions.push(el.scrollTop)
    }

    return positions
  })
  await expect(last).toHaveAttribute('aria-expanded', 'true')
  await expect(first).toHaveAttribute('aria-expanded', 'false')
  expect(Math.max(...positions) - Math.min(...positions)).toBeLessThanOrEqual(1)

  await page.evaluate(() => window.virtualScrollHarness.loadChannel())
  await expect(last).toBeVisible()
  await expect(last).toHaveAttribute('aria-expanded', 'false')
  await last.press('Enter')
  await expect(last).toHaveAttribute('aria-expanded', 'true')
  await last.press('Space')
  await expect(last).toHaveAttribute('aria-expanded', 'false')
})

test('画面外のプレビューを待たずに末尾を表示し、履歴追加後も位置を保つ', async ({
  page
}) => {
  const preview = Promise.withResolvers<void>()

  await page.addStyleTag({
    content: `
      [data-testid="messages-scroll"] { height: 600px !important; }
      [data-message-id] { min-height: 100px; }
    `
  })

  await page.route('**/api/v3/users/me/unread/test?until=*', route =>
    route.fulfill({ status: 204 })
  )

  await page.route('**/api/v3/channels/test/messages?*', route =>
    route.fulfill({
      json: Array.from({ length: 30 }, (_, i) =>
        i === 8
          ? { ...message(52), content: 'https://example.com/52' }
          : message(60 - i)
      ),
      headers: { 'x-traq-more': 'false' }
    })
  )

  await page.route('**/api/v3/ogp?*', async route => {
    await preview.promise
    await route.fulfill({ json: { type: 'empty' } })
  })

  const first = await page.evaluate(async () => {
    await window.virtualScrollHarness.loadChannel()

    const root = document.querySelector('[data-testid="messages-scroll"]')
    if (!root) throw new Error('missing scroller')

    const findLatest = () => root.querySelector('[data-message-id="60"]')
    let latest = findLatest()

    while (!latest) {
      await new Promise(requestAnimationFrame)
      latest = findLatest()
    }

    return {
      count: root.querySelectorAll('[data-message-id]').length,
      pending: !!root.querySelector('[data-layout-pending]'),
      visibility: getComputedStyle(latest).visibility,
      top: latest.getBoundingClientRect().top
    }
  })

  preview.resolve()

  expect(first.count).toBeLessThan(30)
  expect(first.pending).toBe(true)
  expect(first.visibility).toBe('visible')

  const scroll = page.getByTestId('messages-scroll')
  await expect(scroll.locator('[data-message-id]')).toHaveCount(30)

  const latest = scroll.locator('[data-message-id="60"]')
  await expect(latest).toBeInViewport()

  const top = await latest.evaluate(el => el.getBoundingClientRect().top)
  expect(Math.abs(top - first.top)).toBeLessThanOrEqual(1)
})

test('画面外のリンクプレビューをスクロール後に再利用する', async ({ page }) => {
  const rowHeight = 96

  await page.addStyleTag({
    content: `
      [data-testid="messages-scroll"] { height: 600px !important; }
      [data-message-id] { height: ${rowHeight}px; }
    `
  })

  const targetUrl = 'https://example.com/45'
  const previews: string[] = []

  await page.route('**/api/v3/users/me/unread/test?until=*', route =>
    route.fulfill({ status: 204 })
  )
  await page.route('**/api/v3/channels/test/messages?*', route =>
    route.fulfill({
      json: Array.from({ length: 30 }, (_, i) => ({
        ...message(60 - i),
        content: `Message ${60 - i}\n\nhttps://example.com/${60 - i}`
      })),
      headers: { 'x-traq-more': 'false' }
    })
  )
  await page.route('**/api/v3/ogp?*', async route => {
    const url = new URL(route.request().url()).searchParams.get('url') ?? ''
    previews.push(url)
    await route.fulfill({
      json:
        url === targetUrl
          ? { type: 'website', title: 'Preview 45', images: [], videos: [] }
          : { type: 'empty' }
    })
  })

  const preview = page.waitForEvent('requestfinished', request => {
    const url = new URL(request.url())

    return (
      url.pathname === '/api/v3/ogp' &&
      url.searchParams.get('url') === targetUrl
    )
  })

  await page.evaluate(() => window.virtualScrollHarness.loadChannel())
  const scroll = page.getByTestId('messages-scroll')
  await preview

  await expect(scroll.locator('[data-message-id="45"]')).not.toBeInViewport()
  await expect(scroll.getByText('Preview 45')).toBeAttached()
  await expect(scroll.locator('[data-message-id="31"]')).toBeAttached()

  await scroll.evaluate((el, height) => {
    el.scrollTop = (45 - 31 - 2) * height
  }, rowHeight)
  await expect(scroll.getByText('Preview 45')).toBeInViewport()
  expect(previews.filter(url => url === targetUrl)).toHaveLength(1)
})

test('単体画像はサムネイルの読み込み前から表示領域を確保する', async ({
  page
}) => {
  const id = '00000000-0000-4000-8000-000000000001'
  const content = new URL('/files/' + id, page.url()).href
  const thumbnail = Promise.withResolvers<void>()

  await page.route('**/api/v3/users/me/unread/test?until=*', route =>
    route.fulfill({ status: 204 })
  )
  await page.route('**/api/v3/channels/test/messages?*', route =>
    route.fulfill({
      json: [{ ...message(60), content }],
      headers: { 'x-traq-more': 'false' }
    })
  )
  await page.route('**/api/v3/files/*/meta', route =>
    route.fulfill({
      json: {
        id,
        name: 'portrait.png',
        mime: 'image/png',
        thumbnails: [{ type: 'image', width: 300, height: 450 }]
      }
    })
  )
  await page.route('**/api/v3/files/*/thumbnail', async route => {
    await thumbnail.promise
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="450"/>'
    })
  })

  await page.evaluate(() => window.virtualScrollHarness.loadChannel())
  const image = page.getByAltText('portrait.png')
  const size = () => image.evaluate(el => [el.clientWidth, el.clientHeight])
  const before = await size()
  thumbnail.resolve()
  await image.evaluate(el => (el as HTMLImageElement).decode())

  expect(before[0]).toBeGreaterThan(0)
  expect(await size()).toEqual(before)
})

test('複数画像の応答が前後しても単体用の大きな画像を挟まない', async ({
  page
}) => {
  const ids = [
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002'
  ]
  const second = Promise.withResolvers<void>()
  const content = ids
    .map(id => new URL('/files/' + id, page.url()).href)
    .join('\n')

  await page.route('**/api/v3/users/me/unread/test?until=*', route =>
    route.fulfill({ status: 204 })
  )
  await page.route('**/api/v3/channels/test/messages?*', route =>
    route.fulfill({
      json: [{ ...message(60), content }],
      headers: { 'x-traq-more': 'false' }
    })
  )
  await page.route('**/api/v3/files/*/meta', async route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)
    if (id === ids[1]) await second.promise

    await route.fulfill({
      json: {
        id,
        name: id + '.png',
        mime: 'image/png',
        thumbnails: [{ type: 'image', width: 300, height: 450 }]
      }
    })
  })
  await page.route('**/api/v3/files/*/thumbnail', route =>
    route.fulfill({ path: 'public/img/icons/favicon-32x32.png' })
  )

  await page.evaluate(() => window.virtualScrollHarness.loadChannel())
  const images = page.getByTestId('messages-scroll').locator('img[alt$=".png"]')
  await expect(images).toHaveCount(1)
  await expect(images.first()).not.toHaveAttribute('height')
  second.resolve()
  await expect(images).toHaveCount(2)
  await expect(images.first()).not.toHaveAttribute('height')
})

test('履歴の上限を越えると読んでいる投稿を残して反対側を破棄する', async ({
  page
}) => {
  await page.route('**/api/v3/users/me/unread/test?until=*', route =>
    route.fulfill({ status: 204 })
  )

  await page.route('**/api/v3/channels/test/messages?*', route => {
    const older = new URL(route.request().url()).searchParams.has('until')
    const end = older ? 30 : 330

    return route.fulfill({
      json: Array.from({ length: older ? 30 : 300 }, (_, i) =>
        message(end - i)
      ),
      headers: { 'x-traq-more': String(!older) }
    })
  })

  await page.evaluate(() => window.virtualScrollHarness.loadChannel())

  const scroll = page.getByTestId('messages-scroll')
  const rows = scroll.locator('[data-message-id]')
  const first = scroll.locator('[data-message-id="31"]')

  await expect(scroll.locator('[data-message-id="330"]')).toBeInViewport()
  const original = await first.elementHandle()

  await scroll.evaluate(el => {
    el.scrollTop = 0
  })

  await expect(scroll.locator('[data-message-id="1"]')).toBeAttached()
  await expect(rows).toHaveCount(300)
  await expect(scroll.locator('[data-message-id="330"]')).not.toBeAttached()
  await expect(first).toBeInViewport()

  expect(await first.evaluate((el, before) => el === before, original)).toBe(
    true
  )
})

test('上端で過去ログを待っている間も、追加後も先頭の本文の位置を保つ', async ({
  page
}) => {
  const history = Promise.withResolvers<void>()
  await page.route('**/api/v3/users/me/unread/test?until=*', route =>
    route.fulfill({ status: 204 })
  )
  await page.route('**/api/v3/channels/test/messages?*', async route => {
    const older = new URL(route.request().url()).searchParams.has('until')
    if (older) await history.promise

    const end = older ? 30 : 60
    await route.fulfill({
      json: Array.from({ length: 30 }, (_, i) => message(end - i)),
      headers: { 'x-traq-more': String(!older) }
    })
  })

  await page.evaluate(() => window.virtualScrollHarness.loadChannel())
  const scroll = page.getByTestId('messages-scroll')
  const first = scroll.getByText('Message 31', { exact: true })
  await expect(scroll.getByText('Message 60', { exact: true })).toBeInViewport()
  await expect(first).toBeAttached()

  await scroll.evaluate(el => {
    el.scrollTop = 0
  })
  await expect(first).toBeInViewport()
  const before = await first.evaluate(el => el.getBoundingClientRect().top)
  history.resolve()

  await expect(scroll.getByText('Message 30', { exact: true })).toBeAttached()
  const after = await first.evaluate(async el => {
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    return el.getBoundingClientRect().top
  })

  expect(Math.abs(after - before)).toBeLessThanOrEqual(1)
})

test('リンク先から末尾までスクロールすると既読を送る', async ({ page }) => {
  let reads = 0
  await page.route('**/api/v3/users/me/unread/test?until=*', async route => {
    reads++
    await route.fulfill({ status: 204 })
  })
  await page.route('**/api/v3/messages/10', route =>
    route.fulfill({ json: message(10) })
  )
  await page.route('**/api/v3/channels/test/messages?*', async route => {
    const params = new URL(route.request().url()).searchParams
    const data =
      params.get('order') === 'asc'
        ? Array.from({ length: 20 }, (_, i) => message(11 + i))
        : Array.from({ length: 9 }, (_, i) => message(9 - i))
    await route.fulfill({ json: data, headers: { 'x-traq-more': 'false' } })
  })
  await page.evaluate(() => window.virtualScrollHarness.loadChannel('10'))
  const scroll = page.getByTestId('messages-scroll')
  await expect(scroll.getByText('Message 10', { exact: true })).toBeInViewport()
  expect(reads).toBe(0)
  const latest = scroll.locator('[data-message-id="30"]')
  await scroll.evaluate(el => {
    el.scrollTop = el.scrollHeight - el.clientHeight - 240
  })
  await expect(latest).toBeInViewport()
  expect(reads).toBe(0)
  await scroll.evaluate(el => {
    el.scrollTop = el.scrollHeight
  })
  await expect.poll(() => reads).toBe(1)
})

test('同じチャンネルで次の未読区間の先頭に区切りを移す', async ({ page }) => {
  const reads: (string | null)[] = []
  await page.route('**/api/v3/users/me/unread/test?until=*', async route => {
    reads.push(new URL(route.request().url()).searchParams.get('until'))
    await route.fulfill({ status: 204 })
  })
  await page.route('**/api/v3/channels/test/messages?*', route =>
    route.fulfill({
      json: [message(31), message(30)],
      headers: { 'x-traq-more': 'false' }
    })
  )
  await page.evaluate(() => window.virtualScrollHarness.loadChannel())
  await expect.poll(() => reads).toEqual(['31'])
  const scroll = page.getByTestId('messages-scroll')
  const separator = (id: number) =>
    scroll.locator('[data-message-id="' + id + '"]').getByText('ここから未読')
  await expect(separator(30)).toHaveCount(1)
  await scroll.evaluate(el => {
    el.scrollTop = el.scrollHeight - el.clientHeight - 300
  })
  await expect
    .poll(() => page.evaluate(() => window.virtualScrollHarness.isMonitoring()))
    .toBe(false)
  await page.evaluate(() => window.virtualScrollHarness.setChannelUnread(31))
  await expect(separator(31)).toHaveCount(1)
  await expect(separator(30)).toHaveCount(0)
  expect(reads).toEqual(['31'])
})

test('過去ログの先読みでブラウザのスムーズスクロールを中断しない', async ({
  page
}) => {
  await page.route('**/api/v3/users/me/unread/test?until=*', route =>
    route.fulfill({ status: 204 })
  )

  await page.route('**/api/v3/channels/test/messages?*', route => {
    const older = new URL(route.request().url()).searchParams.has('until')

    return route.fulfill({
      json: Array.from({ length: older ? 10 : 120 }, (_, i) =>
        message((older ? 180 : 300) - i)
      ),
      headers: { 'x-traq-more': String(!older) }
    })
  })

  await page.evaluate(() => window.virtualScrollHarness.loadChannel())
  const scroll = page.getByTestId('messages-scroll')
  await expect(
    scroll.getByText('Message 300', { exact: true })
  ).toBeInViewport()

  const anchor = scroll.locator('[data-message-id="186"]')
  await expect(scroll.locator('[data-message-id="181"]')).toBeAttached()

  const expected = await scroll.evaluate(el => {
    const target = el.clientHeight / 2
    const row = el.querySelector('[data-message-id="186"]')
    if (!row) throw new Error('missing anchor')

    const top = row.getBoundingClientRect().top + el.scrollTop - target
    el.scrollTo({ top: target, behavior: 'smooth' })

    return top
  })

  // 履歴追加後の scrollTop には追加分の高さも含まれるため、元の行の位置で確認する。
  await expect(scroll.locator('[data-message-id="180"]')).toBeAttached()

  const actual = await anchor.evaluate(row => row.getBoundingClientRect().top)
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(1)
})
