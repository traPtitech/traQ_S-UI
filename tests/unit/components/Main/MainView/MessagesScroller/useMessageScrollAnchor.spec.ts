import { effectScope, nextTick, shallowRef } from 'vue'

import { Virtualizer } from '@tanstack/vue-virtual'

import { useMessageScrollAnchor } from '/@/components/Main/MainView/MessagesScroller/composables/useMessageScrollAnchor'
import { useMessageScrollCorrection } from '/@/components/Main/MainView/MessagesScroller/composables/useMessageScrollCorrection'

const setup = (entryId?: string, hasNewer = () => false) => {
  const ids = shallowRef(['b', 'c', 'd'])
  const root = document.createElement('div')
  Object.defineProperties(root, {
    scrollHeight: { value: 1200 },
    clientHeight: { value: 600 }
  })

  const scope = effectScope()
  const anchor = scope.run(() =>
    useMessageScrollAnchor(shallowRef(root), () => ids.value, hasNewer, entryId)
  )
  if (!anchor) throw new Error('missing anchor')
  onTestFinished(() => scope.stop())

  return { anchor, ids, root }
}

describe('メッセージのスクロール位置の維持', () => {
  it('末尾から50px以内で追従し、再取得中も追従を維持する', () => {
    let refreshing = false
    const { anchor, root } = setup(undefined, () => refreshing)
    anchor.nextTarget(false)

    root.scrollTop = 549
    anchor.onScroll()
    expect(anchor.nextTarget(false)).toBeUndefined()

    root.scrollTop = 550
    anchor.onScroll()
    refreshing = true
    expect(anchor.nextTarget(false)).toEqual({ type: 'latest' })

    refreshing = false
    expect(anchor.nextTarget(false)).toEqual({ type: 'latest' })
  })

  it('履歴の末尾に到達しても最新ページを取得するまでは追従しない', () => {
    const { anchor, root } = setup(undefined, () => true)
    expect(anchor.nextTarget(false)).toBeUndefined()

    root.scrollTop = 600
    anchor.onScroll()
    expect(anchor.nextTarget(false)).toBeUndefined()
  })

  it('次の scroll イベントより先に前の操作の終了判定が走ってもジャンプ先の固定を解除する', () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })

    const { anchor, root } = setup('c')
    const onScrollEnd = vi.fn()
    const { motion, observeOffset, scrollToFn } = useMessageScrollCorrection(
      shallowRef(true),
      anchor.onMovement,
      onScrollEnd
    )
    const instance = new Virtualizer<HTMLElement, HTMLElement>({
      count: 3,
      estimateSize: () => 400,
      getScrollElement: () => root,
      observeElementRect: vi.fn(),
      observeElementOffset: observeOffset,
      scrollToFn,
      isScrollingResetDelay: 150
    })
    instance.scrollElement = root
    instance.targetWindow = window
    const stop = observeOffset(instance, vi.fn())
    onTestFinished(() => stop?.())

    anchor.nextTarget(false)
    root.dispatchEvent(new Event('scroll'))
    expect(anchor.atEntry).toBe(true)

    root.scrollTop = 180
    vi.advanceTimersByTime(150)
    expect(onScrollEnd).not.toHaveBeenCalled()

    root.dispatchEvent(new Event('scroll'))
    expect(anchor.atEntry).toBe(false)
    expect(motion.direction).toBe('down')

    vi.advanceTimersByTime(150)
    expect(onScrollEnd).toHaveBeenCalledOnce()
  })

  it('ジャンプ先と旧先頭が両方見えている間は操作を始めるまでジャンプ先を優先する', async () => {
    const { anchor, ids } = setup('d')
    expect(anchor.nextTarget(false)).toEqual({ type: 'entry', index: 2 })

    ids.value = ['a', ...ids.value]
    await nextTick()
    anchor.onMeasure(0)
    expect(anchor.shouldAdjust(2, false)).toBe(true)
    expect(anchor.shouldAdjust(3, false)).toBe(false)

    anchor.onMovement({ startIndex: 0, endIndex: 3 }, 300)
    expect(anchor.shouldAdjust(2, false)).toBe(false)
    expect(anchor.shouldAdjust(0, false)).toBe(true)
    expect(anchor.nextTarget(false)).toBeUndefined()
  })

  it('リストの縮小で末尾に移動してもジャンプ先を維持し、投稿の削除で解除する', async () => {
    const { anchor, ids } = setup('c')
    anchor.nextTarget(false)
    anchor.onMovement({ startIndex: 0, endIndex: 2 }, 800)
    expect(anchor.atEntry).toBe(true)

    ids.value = ['b', 'd']
    await nextTick()
    expect(anchor.atEntry).toBe(false)
    expect(anchor.shouldAdjust(0, false)).toBe(false)
  })

  it('追加行の初回計測までは旧先頭の高さの変化も補正する', async () => {
    const { anchor, ids } = setup()
    ids.value = ['a', ...ids.value]
    await nextTick()

    const range = { startIndex: 0, endIndex: 0 }
    anchor.onMovement(range, 300)
    expect(anchor.shouldAdjust(1, false)).toBe(true)
    anchor.onMeasure(0)
    expect(anchor.shouldAdjust(1, false)).toBe(false)
    expect(anchor.shouldAdjust(0, false)).toBe(true)

    anchor.onMovement(range, 200)
    expect(anchor.shouldAdjust(0, false)).toBe(false)
    expect(anchor.shouldAdjust(0, true)).toBe(true)
  })

  it('遡り始めに保留した末尾追従を、末尾から離れたら解除する', () => {
    const { anchor, root } = setup()
    expect(anchor.nextTarget(false)).toEqual({ type: 'latest' })
    expect(anchor.nextTarget(true)).toBeUndefined()
    expect(anchor.followPending).toBe(true)

    root.scrollTop = 400
    anchor.onScroll()
    expect(anchor.followPending).toBe(false)
    expect(anchor.nextTarget(false)).toBeUndefined()

    root.scrollTop = 600
    anchor.onScroll()
    expect(anchor.nextTarget(false)).toEqual({ type: 'latest' })
  })
})
