import { effectScope, nextTick, shallowRef } from 'vue'

import { useInitialLayout } from '/@/components/Main/MainView/MessagesScroller/composables/useInitialLayout'

describe('メッセージの初回表示', () => {
  const setup = () => {
    const root = document.createElement('div')
    const row = document.createElement('div')
    row.dataset['messageId'] = '1'
    root.append(row)

    const scope = effectScope()
    const layout = scope.run(() =>
      useInitialLayout(shallowRef(root), () => true)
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

  it('チャンネルを離れたら表示待ちを破棄する', () => {
    const { revealed, scope } = setup()
    vi.advanceTimersToNextFrame()
    scope.stop()
    vi.advanceTimersByTime(200)
    expect(revealed.value).toBe(false)
  })
})
