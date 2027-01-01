import { effectScope, nextTick, shallowRef } from 'vue'

import { useInitialLayout } from '/@/components/Main/MainView/MessagesScroller/composables/useInitialLayout'

describe('メッセージの初回表示', () => {
  const setup = (startAtLatest = false) => {
    const root = document.createElement('div')
    const row = document.createElement('div')
    row.dataset['messageId'] = '1'
    root.append(row)

    if (startAtLatest) {
      row.dataset['layoutPending'] = 'true'
      root.getBoundingClientRect = () => new DOMRect(0, 0, 320, 600)
      row.getBoundingClientRect = () => new DOMRect(0, 400, 320, 200)
    }

    const scope = effectScope()
    const layout = scope.run(() =>
      useInitialLayout(shallowRef(root), () => true, startAtLatest)
    )
    if (!layout) throw new Error('missing layout')

    return { ...layout, root, row, scope }
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('スクロール位置が変わっている間は待ち、安定したら表示する', async () => {
    const { root, revealed, scope } = setup()
    vi.advanceTimersToNextFrame()
    root.scrollTop = 100
    vi.advanceTimersToNextFrame()
    expect(revealed.value).toBe(false)

    vi.advanceTimersToNextFrame()
    expect(revealed.value).toBe(true)
    await nextTick()
    expect(vi.getTimerCount()).toBe(0)
    scope.stop()
  })

  it.each(['aria-busy', 'data-layout-pending'])(
    '%s が残っていても上限に達したら表示する',
    attribute => {
      const { row, revealed, scope } = setup()
      row.setAttribute(attribute, 'true')
      vi.advanceTimersToNextFrame()
      vi.advanceTimersByTime(79)
      expect(revealed.value).toBe(false)
      vi.advanceTimersByTime(1)
      expect(revealed.value).toBe(true)
      scope.stop()
    }
  )

  it('末尾の表示では準備中の行が画面外に出たら待機を終える', () => {
    const { row, revealed, scope } = setup(true)

    vi.advanceTimersToNextFrame()
    vi.advanceTimersToNextFrame()
    expect(revealed.value).toBe(false)

    row.getBoundingClientRect = () => new DOMRect(0, -200, 320, 200)
    vi.advanceTimersToNextFrame()
    expect(revealed.value).toBe(true)

    scope.stop()
  })

  it('チャンネルを離れたら表示待ちを破棄する', () => {
    const { revealed, scope } = setup()
    vi.advanceTimersToNextFrame()
    scope.stop()
    vi.advanceTimersByTime(200)
    expect(revealed.value).toBe(false)
  })
})
