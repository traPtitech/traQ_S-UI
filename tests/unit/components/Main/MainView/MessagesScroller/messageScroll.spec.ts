import {
  createScrollMotion,
  getPrefetchPlan,
  getPreparationIds,
  getRenderRange
} from '/@/components/Main/MainView/MessagesScroller/messageScroll'

describe('メッセージの描画範囲', () => {
  it('同じまとまりの中で移動しても描画範囲を保つ', () => {
    const before = getRenderRange({ startIndex: 9, endIndex: 12 }, 6, 30)
    const after = getRenderRange({ startIndex: 11, endIndex: 14 }, 6, 30)

    expect(before).toEqual({ startIndex: 3, endIndex: 20 })
    expect(after).toEqual(before)
  })

  it('端の余白を履歴の範囲内に収める', () => {
    expect(getRenderRange({ startIndex: 0, endIndex: 3 }, 6, 5)).toEqual({
      startIndex: 0,
      endIndex: 4
    })
  })
})

describe('描画準備範囲', () => {
  const ids = Array.from({ length: 30 }, (_, i) => String(i))
  const range = { startIndex: 10, endIndex: 13 }

  it('描画済みの範囲を除き、進行方向の近い順に準備する', () => {
    expect(getPreparationIds(ids, range, 2, 'up')).toEqual(['5', '4', '3', '2'])

    expect(getPreparationIds(ids, range, 2, 'down')).toEqual([
      '18',
      '19',
      '20',
      '21'
    ])

    expect(getPreparationIds(ids, range, 2, undefined)).toEqual([
      '5',
      '18',
      '4',
      '19'
    ])
  })

  it('端では準備できる側を優先し、反対の端に回り込まない', () => {
    const start = { startIndex: 0, endIndex: 2 }
    expect(getPreparationIds(ids, start, 6, 'up')).toEqual([])
    expect(getPreparationIds(ids, start, 6, undefined)).toEqual([
      '9',
      '10',
      '11'
    ])
  })
})

describe('メッセージの先読み', () => {
  const distances = {
    height: 600,
    older: 1200,
    newer: 1200,
    averageRowHeight: 64,
    maxPageSize: 90
  }

  it('停止中は上下とも1画面以内で読み込み、両端が近いときは新着を優先する', () => {
    const motion = createScrollMotion()
    expect(getPrefetchPlan(motion, distances).load).toBeUndefined()
    expect(getPrefetchPlan(motion, { ...distances, older: 600 }).load).toBe(
      'older'
    )
    expect(
      getPrefetchPlan(motion, { ...distances, older: 0, newer: 0 }).load
    ).toBe('newer')
  })

  it('両方向とも取得できる場合は低速でも移動方向を優先する', () => {
    const motion = createScrollMotion()
    const nearBoth = { ...distances, older: 400, newer: 300 }
    motion.move(-1, 0)
    expect(getPrefetchPlan(motion, nearBoth).load).toBe('older')

    motion.move(1, 16)
    expect(getPrefetchPlan(motion, nearBoth).load).toBe('newer')
  })

  it('最初の実測速度で先読みを開始し、次の計測から速度を平滑化する', () => {
    const motion = createScrollMotion()
    motion.move(-144, 0)
    expect(motion.speed).toBe(0)

    motion.move(-144, 16)
    expect(motion.speed).toBe(9)
    expect(getPrefetchPlan(motion, distances).fetchLimit).toBe(80)

    motion.move(-64, 32)
    expect(motion.speed).toBeCloseTo(7)
  })

  it('400ms先までの移動量に半画面を加え、移動方向だけ最大6画面まで広げる', () => {
    const motion = createScrollMotion()
    motion.move(-60, 0)
    motion.move(-48, 16)
    expect(motion.speed).toBeCloseTo(3)
    expect(getPrefetchPlan(motion, distances)).toMatchObject({
      load: 'older',
      olderMargin: 1500,
      newerMargin: 600,
      fetchLimit: 30
    })
    expect(
      getPrefetchPlan(motion, { ...distances, older: 1501 }).load
    ).toBeUndefined()

    motion.move(-600, 32)
    expect(getPrefetchPlan(motion, { ...distances, older: 3600 }).load).toBe(
      'older'
    )
    expect(
      getPrefetchPlan(motion, { ...distances, older: 3601 }).load
    ).toBeUndefined()
    expect(
      getPrefetchPlan(motion, {
        ...distances,
        older: Infinity,
        newer: 600
      })
    ).toMatchObject({ load: 'newer', fetchLimit: 30 })
  })

  it.each([
    [0.5, 64, 30],
    [9, 64, 80],
    [9, 96, 50],
    [9, 160, 30],
    [30, 64, 90]
  ])(
    '速度 %d px/ms・行高 %d px では500ms分を10件単位で切り上げて%d件取得する',
    (speed, averageRowHeight, expected) => {
      const plan = getPrefetchPlan(
        { direction: 'up', speed },
        { ...distances, older: 100, averageRowHeight }
      )
      expect(plan.fetchLimit).toBe(expected)
    }
  )

  it('取得元が固定件数の場合は高速でも30件を維持する', () => {
    const plan = getPrefetchPlan(
      { direction: 'down', speed: 10 },
      { ...distances, maxPageSize: 30 }
    )
    expect(plan.fetchLimit).toBe(30)
  })

  it('方向転換と停止で過去の速度をリセットする', () => {
    const motion = createScrollMotion()
    motion.move(-200, 0)
    motion.move(-200, 16)
    motion.move(200, 32)
    expect(getPrefetchPlan(motion, distances).load).toBeUndefined()

    motion.move(80, 48)
    expect(getPrefetchPlan(motion, distances)).toMatchObject({
      load: 'newer',
      olderMargin: 600,
      newerMargin: 2300,
      fetchLimit: 40
    })

    motion.reset()
    expect(getPrefetchPlan(motion, distances).load).toBeUndefined()
    expect(motion.direction).toBeUndefined()
  })
})
