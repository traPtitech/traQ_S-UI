import { type Ref, computed, ref, watch } from 'vue'

import { useEventListener, useRafFn } from '@vueuse/core'

import {
  type StampPickerTab,
  getStampSetKey
} from '/@/store/ui/stampPickerSettings'

const TOUCH_DELAY = 350
const MOVE_THRESHOLD = 4
const SCROLL_EDGE = 30
const SCROLL_SPEED = 400

type Gesture = {
  pointer: PointerEvent
  list: HTMLElement
  index: number
}

export const useStampTabReorder = (
  strip: Readonly<Ref<HTMLElement | null>>,
  props: { sortable: boolean; stampSets: StampPickerTab[] },
  tabOrder: Ref<string[]>
) => {
  let gesture: Gesture | undefined
  let clientX = 0
  let suppressClick = false

  const drag = ref<{ from: number; to: number }>()
  const isDragging = computed(() => !!drag.value)

  const updateDestination = (x: number) => {
    if (!gesture || !drag.value) return

    // CSS の移動量を含まないタブ列の座標から、列外でも同じ基準で挿入先を求める
    const { left, width } = gesture.list.getBoundingClientRect()
    if (!width) return

    const count = props.stampSets.length
    const index = Math.floor(((x - left) / width) * count)
    drag.value.to = Math.max(0, Math.min(index, count - 1))
  }

  useEventListener(strip, 'scroll', () => updateDestination(clientX))

  const { pause, resume } = useRafFn(
    ({ delta }) => {
      const element = strip.value
      if (!element) return

      const { left, right } = element.getBoundingClientRect()
      const edge = Math.min(SCROLL_EDGE, (right - left) / 2)
      const direction =
        clientX < left + edge ? -1 : clientX > right - edge ? 1 : 0
      if (!direction) return

      element.scrollLeft +=
        (direction * SCROLL_SPEED * Math.min(delta, 50)) / 1000
    },
    { immediate: false }
  )

  const cancel = () => {
    pause()
    drag.value = undefined
    gesture = undefined
  }

  watch([() => props.sortable, () => props.stampSets], cancel)
  useEventListener('blur', cancel)

  useEventListener(
    'keydown',
    event => {
      if (event.key !== 'Escape' || !gesture) return

      if (isDragging.value) event.stopPropagation()
      cancel()
    },
    { capture: true }
  )

  const onPointerDown = (event: PointerEvent, index: number) => {
    if (!event.isPrimary || event.button !== 0) return

    suppressClick = false
    if (!props.sortable || !(event.currentTarget instanceof HTMLElement)) return

    const button = event.currentTarget
    const list = button.parentElement
    if (!list || gesture) return

    button.setPointerCapture(event.pointerId)
    gesture = { pointer: event, list, index }
  }

  const onPointerMove = (event: PointerEvent) => {
    if (!gesture || gesture.pointer.pointerId !== event.pointerId) return

    if (!isDragging.value) {
      const { pointer, index } = gesture
      const distance = Math.hypot(
        event.clientX - pointer.clientX,
        event.clientY - pointer.clientY
      )
      if (distance < MOVE_THRESHOLD) return

      if (
        pointer.pointerType === 'touch' &&
        event.timeStamp - pointer.timeStamp < TOUCH_DELAY
      ) {
        cancel()
        return
      }

      suppressClick = true
      drag.value = { from: index, to: index }
      resume()
    }

    clientX = event.clientX
    updateDestination(clientX)
  }

  const onPointerUp = (event: PointerEvent) => {
    if (gesture?.pointer.pointerId !== event.pointerId) return

    updateDestination(event.clientX)
    const move = drag.value
    cancel()
    if (!move || move.from === move.to) return

    const keys = props.stampSets.map(getStampSetKey)
    const [moved] = keys.splice(move.from, 1)
    if (moved === undefined) return

    keys.splice(move.to, 0, moved)
    tabOrder.value = keys
  }

  const onPointerCancel = (event: PointerEvent) => {
    if (gesture?.pointer.pointerId === event.pointerId) cancel()
  }

  // 長押し前のスワイプはブラウザーの慣性スクロールに任せる
  const onTouchMove = (event: TouchEvent) => {
    if (isDragging.value && event.cancelable) event.preventDefault()
  }

  const onClickCapture = (event: MouseEvent) => {
    if (suppressClick && event.detail > 0) event.stopPropagation()
  }

  const offset = (index: number) => {
    if (!drag.value) return 0

    const { from, to } = drag.value
    if (index === from) return to - from
    if (from < index && index <= to) return -1
    if (to <= index && index < from) return 1
    return 0
  }

  return {
    isDragging,
    offset,
    onPointerDown,
    listListeners: {
      onPointermove: onPointerMove,
      onPointerup: onPointerUp,
      onPointercancel: onPointerCancel,
      onLostpointercapture: onPointerCancel,
      onTouchmove: onTouchMove,
      onClickCapture
    }
  }
}
