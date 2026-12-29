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

test('コードブロックの開閉を再マウント前の状態で復元し、チャンネルを開き直すと初期化する', async ({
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
        { ...message(120), content },
        ...Array.from({ length: 89 }, (_, i) => message(119 - i))
      ],
      headers: { 'x-traq-more': 'false' }
    })
  )

  await page.evaluate(() => window.virtualScrollHarness.loadChannel())
  const scroll = page.getByTestId('messages-scroll')
  const row = scroll.locator('[data-message-id="120"]')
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
  await expect(row).toHaveCount(0)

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

test('描画範囲の外で準備したリンクプレビューをスクロール後に再利用する', async ({
  page
}) => {
  const rowHeight = 96

  await page.addStyleTag({
    content: `
      [data-testid="messages-scroll"] { height: 600px !important; }
      [data-message-id] { height: ${rowHeight}px; }
    `
  })

  // 末尾の2ページ（61〜120番）の外で先読みを確認するため、58番を使う。
  const targetUrl = 'https://example.com/58'
  const previews: string[] = []

  await page.route('**/api/v3/users/me/unread/test?until=*', route =>
    route.fulfill({ status: 204 })
  )
  await page.route('**/api/v3/channels/test/messages?*', route =>
    route.fulfill({
      json: Array.from({ length: 90 }, (_, i) => ({
        ...message(120 - i),
        content: `Message ${120 - i}\n\nhttps://example.com/${120 - i}`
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
          ? { type: 'website', title: 'Preview 58', images: [], videos: [] }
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
  await expect(scroll.locator('[data-message-id="58"]')).toHaveCount(0)
  expect(previews).not.toContain('https://example.com/31')

  await scroll.evaluate((el, height) => {
    el.scrollTop = (58 - 31 - 2) * height
  }, rowHeight)

  await expect(scroll.getByText('Preview 58')).toBeInViewport()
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
