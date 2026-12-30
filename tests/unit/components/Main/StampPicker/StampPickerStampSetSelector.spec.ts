import { mount } from '@vue/test-utils'

import StampPickerStampSetSelector from '/@/components/Main/StampPicker/StampPickerStampSetSelector.vue'
import type { StampPickerTab } from '/@/store/ui/stampPickerSettings'

vi.mock('/@/components/UI/StampSetIcon.vue', () => ({
  default: { template: '<span />' }
}))

const tabs: StampPickerTab[] = [
  { type: 'history', id: '', label: 'History' },
  { type: 'palette', id: 'a', label: 'A' },
  { type: 'palette', id: 'b', label: 'B' }
]

const setup = () => {
  const wrapper = mount(StampPickerStampSetSelector, {
    props: {
      currentStampSet: { type: 'palette', id: 'b' },
      stampSets: tabs,
      sortable: true,
      tabOrder: []
    }
  })

  const list = wrapper.get('[role="group"]')
  const tab = wrapper.get('button')
  const capture = vi.fn()
  Object.defineProperty(tab.element, 'setPointerCapture', { value: capture })
  vi.spyOn(list.element, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(100 - wrapper.element.scrollLeft, 100, 96, 36)
  )

  const pointer = (
    type: string,
    x = 116,
    pointerType = 'mouse',
    timeStamp = 0
  ) => {
    const event = new PointerEvent(type, {
      bubbles: true,
      pointerType,
      pointerId: 1,
      isPrimary: true,
      clientX: x,
      clientY: type === 'pointerdown' ? 118 : 40
    })

    Object.defineProperty(event, 'timeStamp', { value: timeStamp })
    tab.element.dispatchEvent(event)
  }

  const touchMove = () => {
    const event = new TouchEvent('touchmove', {
      bubbles: true,
      cancelable: true
    })

    tab.element.dispatchEvent(event)
    return event
  }

  return { wrapper, tab, pointer, capture, touchMove }
}

describe('StampPickerStampSetSelector', () => {
  const hasDragCursor = () =>
    document.documentElement.hasAttribute('data-stamp-tab-dragging')

  it.each(['pointerup', 'pointercancel', 'lostpointercapture'])(
    'shows the global cursor only while dragging until %s',
    async type => {
      const { wrapper, pointer } = setup()

      pointer('pointerdown')
      await wrapper.vm.$nextTick()
      expect(hasDragCursor()).toBe(false)

      pointer('pointermove', 150)
      await wrapper.vm.$nextTick()
      expect(hasDragCursor()).toBe(true)

      pointer(type, 150)
      await wrapper.vm.$nextTick()
      expect(hasDragCursor()).toBe(false)

      wrapper.unmount()
    }
  )

  it('clears the global drag cursor when unmounted mid-drag', async () => {
    const { wrapper, pointer } = setup()

    pointer('pointerdown')
    pointer('pointermove', 150)
    await wrapper.vm.$nextTick()
    expect(hasDragCursor()).toBe(true)

    wrapper.unmount()
    expect(hasDragCursor()).toBe(false)
  })

  it('commits only on drop outside the row and accepts the next click', async () => {
    const { wrapper, tab, pointer, capture } = setup()

    pointer('pointerdown')
    expect(capture).toHaveBeenCalledWith(1)
    pointer('pointermove', 300)
    expect(wrapper.emitted('update:tabOrder')).toBeUndefined()

    pointer('pointerup', 300)
    expect(wrapper.emitted('update:tabOrder')).toEqual([
      [['palette:a', 'palette:b', 'history']]
    ])

    await tab.trigger('click', { detail: 1 })
    expect(wrapper.emitted('update:currentStampSet')).toBeUndefined()

    pointer('pointerdown')
    pointer('pointerup')
    await tab.trigger('click', { detail: 1 })
    expect(wrapper.emitted('update:currentStampSet')).toHaveLength(1)
    wrapper.unmount()
  })

  it('updates the preview when scrolling under a stationary pointer', async () => {
    const { wrapper, tab, pointer } = setup()

    pointer('pointerdown')
    pointer('pointermove', 150)
    await wrapper.vm.$nextTick()
    expect(tab.attributes('style')).toContain('100%')

    wrapper.element.scrollLeft = 32
    await wrapper.trigger('scroll')
    expect(tab.attributes('style')).toContain('200%')
    expect(wrapper.emitted('update:tabOrder')).toBeUndefined()

    pointer('pointerup', 150)
    expect(wrapper.emitted('update:tabOrder')).toEqual([
      [['palette:a', 'palette:b', 'history']]
    ])

    wrapper.unmount()
  })

  it('uses the drop position when it differs from the last pointermove', () => {
    const { wrapper, pointer } = setup()

    pointer('pointerdown')
    pointer('pointermove', 150)
    pointer('pointerup', 180)

    expect(wrapper.emitted('update:tabOrder')).toEqual([
      [['palette:a', 'palette:b', 'history']]
    ])

    wrapper.unmount()
  })

  it.each(['pointercancel', 'lostpointercapture'])(
    'discards the preview on %s',
    async type => {
      const { wrapper, tab, pointer } = setup()

      pointer('pointerdown')
      pointer('pointermove', 150)
      await wrapper.vm.$nextTick()
      expect(tab.attributes('style')).toContain('100%')

      pointer(type)
      pointer('pointerup', 150)
      await wrapper.vm.$nextTick()
      expect(tab.attributes('style')).not.toContain('100%')
      expect(wrapper.emitted('update:tabOrder')).toBeUndefined()
      wrapper.unmount()
    }
  )

  it('consumes Escape before the search input only while dragging', () => {
    const { wrapper, pointer } = setup()
    const input = document.createElement('input')
    const reset = vi.fn((event: KeyboardEvent) => event.stopPropagation())

    input.addEventListener('keydown', reset)
    document.body.append(input)

    const escape = () =>
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      )

    try {
      pointer('pointerdown')
      pointer('pointermove', 150)
      escape()
      pointer('pointerup', 150)

      expect(reset).not.toHaveBeenCalled()
      expect(wrapper.emitted('update:tabOrder')).toBeUndefined()

      escape()
      expect(reset).toHaveBeenCalledOnce()
    } finally {
      input.remove()
      wrapper.unmount()
    }
  })

  it('reorders tabs after a touch long press', () => {
    const { wrapper, pointer, touchMove } = setup()

    pointer('pointerdown', 116, 'touch')
    pointer('pointermove', 180, 'touch', 350)
    expect(touchMove().defaultPrevented).toBe(true)
    pointer('pointerup', 180, 'touch', 400)

    expect(wrapper.emitted('update:tabOrder')).toEqual([
      [['palette:a', 'palette:b', 'history']]
    ])

    wrapper.unmount()
  })

  it('leaves an immediate touch swipe to native scrolling', () => {
    const { wrapper, pointer, touchMove } = setup()

    pointer('pointerdown', 116, 'touch')
    pointer('pointermove', 180, 'touch')
    expect(touchMove().defaultPrevented).toBe(false)
    pointer('pointerup', 180, 'touch')
    expect(wrapper.emitted('update:tabOrder')).toBeUndefined()
    wrapper.unmount()
  })
})
