import {
  createScrollMotion,
  getPrefetchPlan
} from '/@/components/Main/MainView/MessagesScroller/messageScroll'

const position = { height: 600, older: 1200, newer: 1200 }

describe('メッセージの先読み', () => {
  it('停止中は1画面以内で読み込み、両端が近いときは新着を優先する', () => {
    expect(getPrefetchPlan(position, undefined, 60).load).toBeUndefined()

    expect(
      getPrefetchPlan({ ...position, older: 600 }, undefined, 60).load
    ).toBe('older')

    expect(
      getPrefetchPlan({ ...position, older: 0, newer: 0 }, undefined, 60).load
    ).toBe('newer')
  })

  it.each(['older', 'newer'] as const)(
    '進行方向 %s のみ2画面手前で通信を始める',
    direction => {
      expect(getPrefetchPlan(position, direction, 60).load).toBe(direction)

      expect(
        getPrefetchPlan({ ...position, [direction]: 1201 }, direction, 60).load
      ).toBeUndefined()
    }
  )

  it.each([
    [100, 10],
    [42, 15],
    [12, 30]
  ])('平均行高 %d px で %d 件を取得する', (height, count) => {
    expect(getPrefetchPlan(position, 'older', height).fetchLimit).toBe(count)
  })
})

describe('履歴の反映', () => {
  it.each(['older', 'newer'] as const)(
    '移動中は %s の端まで反映を待つ',
    async edge => {
      const motion = createScrollMotion()
      const { signal } = new AbortController()
      const delta = edge === 'older' ? -60 : 60
      motion.move(delta, position)

      const applied = vi.fn()
      const wait = motion.waitForScroll(edge, position, signal)
      expect(wait).toBeDefined()

      const done = wait?.then(applied)

      motion.move(delta, { ...position, [edge]: 200 })
      await Promise.resolve()
      expect(applied).not.toHaveBeenCalled()

      motion.move(delta, { ...position, [edge]: 0 })
      await done
      expect(applied).toHaveBeenCalledOnce()
    }
  )

  it('停止中やすでに端にいるときは即時に反映する', () => {
    const motion = createScrollMotion()
    const { signal } = new AbortController()

    expect(motion.waitForScroll('older', position, signal)).toBeUndefined()

    motion.move(-10, position)

    expect(
      motion.waitForScroll('older', { ...position, older: 0 }, signal)
    ).toBeUndefined()
  })

  it('途中で停止したら保留した履歴を反映する', async () => {
    const motion = createScrollMotion()
    motion.move(-30, position)

    const wait = motion.waitForScroll(
      'older',
      position,
      new AbortController().signal
    )

    motion.reset()
    await wait
    expect(motion.direction).toBeUndefined()
  })
})
