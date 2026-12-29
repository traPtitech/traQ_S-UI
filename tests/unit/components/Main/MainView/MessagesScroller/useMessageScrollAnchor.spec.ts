import { h, nextTick, reactive, shallowRef } from 'vue'

import { enableAutoUnmount, mount } from '@vue/test-utils'

import useMessageScrollAnchor from '/@/components/Main/MainView/MessagesScroller/composables/useMessageScrollAnchor'

enableAutoUnmount(afterEach)
afterEach(() => vi.unstubAllGlobals())

function setup(entryMessageId?: string, isReachedLatest = true) {
  let resize!: () => void
  const disconnect = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resize = callback
      }
      observe = vi.fn()
      unobserve = vi.fn()
      disconnect = disconnect
    }
  )

  const props = reactive({
    messageIds: Array.from({ length: 10 }, (_, i) => String(i)),
    entryMessageId,
    isReachedLatest,
    isReachedEnd: false
  })
  const root = document.createElement('div')
  const viewport = document.createElement('div')
  root.append(viewport)

  let top = 0
  const heights = new Map<string, number>()
  const height = (id: string) => heights.get(id) ?? 100
  const offset = (index: number) =>
    props.messageIds.slice(0, index).reduce((sum, id) => sum + height(id), 0)

  Object.defineProperties(root, {
    clientHeight: { value: 300 },
    scrollHeight: { get: () => offset(props.messageIds.length) },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = Math.max(0, Math.min(root.scrollHeight - 300, value))
      }
    }
  })

  function row(id: string) {
    const element = document.createElement('div')
    element.dataset['rowId'] = id
    element.getBoundingClientRect = () =>
      new DOMRect(
        0,
        offset(props.messageIds.indexOf(id)) - top,
        100,
        height(id)
      )
    return element
  }

  viewport.append(...props.messageIds.map(row))

  let position!: ReturnType<typeof useMessageScrollAnchor>
  const wrapper = mount({
    setup() {
      position = useMessageScrollAnchor(
        shallowRef(root),
        shallowRef(viewport),
        props,
        0
      )
      return () => h('div')
    }
  })

  const scroll = (value: number) => {
    root.scrollTop = value
    position.recordScroll()
  }

  return {
    root,
    viewport,
    row,
    props,
    scroll,
    resize,
    heights,
    position,
    wrapper,
    disconnect
  }
}

it('preserves the first visible row across batched changes above, inside and below', () => {
  const { root, scroll, heights, resize } = setup()
  scroll(325)
  resize()
  expect(root.scrollTop).toBe(325)

  heights.set('3', 160).set('4', 160).set('9', 150)
  resize()
  expect(root.scrollTop).toBe(325)

  heights.set('0', 176).set('2', 130)
  resize()
  resize()
  expect(root.scrollTop).toBe(431)

  heights.delete('0')
  resize()
  expect(root.scrollTop).toBe(355)
})

it('preserves a nonzero scroll offset on prepend without counting initial notifications twice', async () => {
  const { root, viewport, props, row, scroll, resize } = setup()
  scroll(7)

  props.messageIds.unshift('older')
  viewport.prepend(row('older'))
  await nextTick()
  expect(root.scrollTop).toBe(107)

  resize()
  expect(root.scrollTop).toBe(107)
})

it('follows only within 50px of latest', () => {
  const { root, scroll, heights, resize } = setup()
  expect(root.scrollTop).toBe(700)

  scroll(650)
  heights.set('9', 140)
  resize()
  expect(root.scrollTop).toBe(740)

  scroll(689)
  heights.set('9', 200)
  resize()
  expect(root.scrollTop).toBe(689)
})

it('keeps following latest while refreshing messages', () => {
  const { root, props, heights, resize } = setup()
  expect(root.scrollTop).toBe(700)

  props.isReachedLatest = false
  heights.set('0', 200)
  resize()
  expect(root.scrollTop).toBe(800)

  props.isReachedLatest = true
  heights.set('9', 150)
  resize()
  expect(root.scrollTop).toBe(850)
})

it('does not follow the end of a historical page', () => {
  const { root, scroll, heights, resize } = setup(undefined, false)
  scroll(700)

  heights.set('9', 180)
  resize()
  expect(root.scrollTop).toBe(700)
})

it('keeps entry at one third until the reader scrolls', () => {
  const { root, scroll, heights, resize, position } = setup('5')
  expect(root.scrollTop).toBe(400)

  position.recordScroll()
  heights.set('4', 180)
  resize()
  expect(root.scrollTop).toBe(480)

  scroll(210)
  heights.set('4', 200)
  resize()
  expect(root.scrollTop).toBe(210)
})

it('restores a reading position and disconnects on unmount', () => {
  const { root, position, heights, resize, wrapper, disconnect } = setup()

  position.restore(250)
  heights.set('0', 150)
  resize()
  expect(root.scrollTop).toBe(300)

  wrapper.unmount()
  expect(disconnect).toHaveBeenCalledOnce()
})

it('keeps the next message stationary when the anchor is deleted', async () => {
  const { root, viewport, props, scroll } = setup()
  scroll(325)

  props.messageIds.splice(3, 1)
  viewport.children[3]?.remove()
  await nextTick()
  expect(root.scrollTop).toBe(225)
})

it('includes separator changes before the visible message', () => {
  const { root, viewport, scroll, heights, resize } = setup()
  const message = document.createElement('div')
  viewport.children[3]?.append(message)
  let separator = 0
  message.getBoundingClientRect = () =>
    new DOMRect(0, 300 + separator - root.scrollTop, 100, 100)
  scroll(325)

  separator = 32
  heights.set('3', 132)
  resize()
  expect(root.scrollTop).toBe(357)
})
