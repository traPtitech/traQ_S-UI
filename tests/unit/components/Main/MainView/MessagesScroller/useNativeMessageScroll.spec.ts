import { createApp, h, nextTick, shallowReactive, shallowRef, toRef } from 'vue'

import { useNativeMessageScroll } from '/@/components/Main/MainView/MessagesScroller/composables/useNativeMessageScroll'

const setup = (hasNewer = false, entryMessageId?: string) => {
  const root = document.createElement('div')
  const list = document.createElement('div')

  const props = shallowReactive({
    messageIds: ['a', 'b', 'c'],
    hasNewer,
    entryMessageId
  })

  const height = 300
  let offset = 0

  Object.defineProperties(root, {
    scrollTop: {
      get: () => offset,
      set: (value: number) => {
        offset = Math.max(0, Math.min(root.scrollHeight - height, value))
      }
    },
    clientHeight: { value: height },
    scrollHeight: { get: () => props.messageIds.length * height }
  })

  const render = () => {
    list.replaceChildren()

    props.messageIds.forEach((_, i) => {
      const row = document.createElement('div')

      row.getBoundingClientRect = () =>
        new DOMRect(0, i * height - root.scrollTop, 300, height)

      list.append(row)
    })
  }

  render()

  const create = () =>
    useNativeMessageScroll(
      shallowRef(root),
      shallowRef(list),
      toRef(props, 'messageIds'),
      props,
      vi.fn()
    )

  let scroll!: ReturnType<typeof create>

  const app = createApp({
    setup() {
      scroll = create()
      return () => h('div')
    }
  })

  app.mount(document.createElement('div'))
  onTestFinished(() => app.unmount())

  const replace = async (ids: string[]) => {
    props.messageIds = ids
    render()
    await nextTick()
  }

  const move = (top: number) => {
    root.scrollTop = top
    scroll.onScroll()
  }

  return { root, list, move, replace, scroll }
}

describe('履歴の閲覧位置', () => {
  it('画面上端に一部でも残る投稿を基準にする', () => {
    const { list, move, scroll } = setup()

    move(299)
    expect(scroll.getFirstId()).toBe('a')

    move(300)
    expect(scroll.getFirstId()).toBe('b')

    const row = list.children.item(1)
    if (!row) throw new Error('missing row')

    const measure = vi.spyOn(row, 'getBoundingClientRect')

    move(350)
    expect(measure).not.toHaveBeenCalled()
  })

  it('新しい履歴が残っている間は末尾に追従しない', async () => {
    const { root, move, replace } = setup(true)

    move(600)
    await replace(['a', 'b', 'c', 'd'])

    expect(root.scrollTop).toBe(600)
  })

  it('先頭への追加と反対側の削除を同時に補正する', async () => {
    const { root, replace } = setup(false, 'b')
    expect(root.scrollTop).toBe(200)

    await replace(['z', 'a', 'b'])
    expect(root.scrollTop).toBe(500)
  })

  it('閲覧中の投稿が消えた場合は次の投稿を基準にする', async () => {
    const { root, move, replace } = setup(true)

    move(350)
    await replace(['a', 'c'])

    expect(root.scrollTop).toBe(50)
  })

  it('末尾から離れている間は新着で移動しない', async () => {
    const { root, move, replace } = setup(false, 'a')

    move(549)
    await replace(['a', 'b', 'c', 'd'])

    expect(root.scrollTop).toBe(549)
  })

  it('末尾から50px以内で新着に追従する', async () => {
    const { root, move, replace } = setup(false, 'a')

    move(550)
    await replace(['a', 'b', 'c', 'd'])

    expect(root.scrollTop).toBe(900)
  })
})
