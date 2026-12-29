import {
  pageBounds,
  requiredRows,
  retainPages
} from '/@/components/Main/MainView/MessagesScroller/composables/useMessagePages'

describe('メッセージのページ保持', () => {
  it('表示中のページとその前後1ページを履歴の範囲内で保持する', () => {
    expect(pageBounds(0, 8, 300)).toEqual({ start: 0, end: 60 })
    expect(pageBounds(85, 92, 300)).toEqual({ start: 30, end: 150 })
    expect(pageBounds(290, 299, 300)).toEqual({ start: 240, end: 300 })
    expect(pageBounds(1, 5, 8)).toEqual({ start: 0, end: 8 })
  })

  it('準備済みの範囲を越えると3行ずつ補充する', () => {
    expect(requiredRows(8, 20, 100)).toEqual({ start: 6, end: 21 })
    expect(requiredRows(6, 18, 100)).toEqual({ start: 6, end: 21 })
    expect(requiredRows(7, 21, 22)).toEqual({ start: 6, end: 22 })
  })

  it('近くの投稿を残して遠いページだけを破棄する', () => {
    const previous = { start: 30, end: 120 }
    const required = { start: 90, end: 123 }
    const bounds = { start: 60, end: 150 }

    expect(retainPages(previous, required, bounds)).toEqual({
      start: 60,
      end: 123
    })
  })

  it('ジャンプ直後は移動先の周辺だけを描画する', () => {
    const previous = { start: 0, end: 60 }
    const required = { start: 240, end: 261 }
    const bounds = { start: 210, end: 300 }

    expect(retainPages(previous, required, bounds)).toEqual(required)
  })
})
