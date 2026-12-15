import assert from 'node:assert/strict'

import { effectScope, nextTick, reactive } from 'vue'

import type { SwipeDetectorState } from '/@/composables/mainView/useSwipeDetector'
import useSwipeDrawer from '/@/composables/mainView/useSwipeDrawer'

const createSwipeDrawer = () => {
  const scope = effectScope()
  const swipe = reactive<SwipeDetectorState>({
    lastTouchPosX: 0,
    lastTouchPosY: 0,
    swipeDistanceX: 0,
    swipeSpeedX: 0,
    swipeDirection: 'none',
    isStartingSwipe: false
  })
  const drawer = scope.run(() => useSwipeDrawer(swipe, 'right', 100, 10, 10))
  assert(drawer)

  return { scope, swipe, drawer }
}

describe('useSwipeDrawer', () => {
  let fixture: ReturnType<typeof createSwipeDrawer>

  beforeEach(() => {
    vi.useFakeTimers()
    fixture = createSwipeDrawer()
  })

  afterEach(() => {
    fixture.scope.stop()
    vi.useRealTimers()
  })

  it('cancels the opening animation when closed before its first frame', () => {
    const { drawer } = fixture

    drawer.openDrawer()
    drawer.closeDrawer()
    vi.advanceTimersToNextFrame()

    expect(drawer.swipeDrawerState.currentPosition).toBe(0)
  })

  it('stops animating when a swipe takes over', async () => {
    const { drawer, swipe } = fixture

    drawer.openDrawer()
    vi.advanceTimersToNextFrame()
    const position = drawer.swipeDrawerState.currentPosition
    expect(position).toBeGreaterThan(0)

    swipe.swipeDirection = 'right'
    await nextTick()
    vi.advanceTimersToNextFrame()

    expect(drawer.swipeDrawerState.currentPosition).toBe(position)
  })

  it('cancels the pending animation when reset', () => {
    const { drawer } = fixture

    drawer.openDrawer()
    vi.advanceTimersToNextFrame()
    drawer.resetState()
    vi.advanceTimersToNextFrame()

    expect(drawer.swipeDrawerState.currentPosition).toBe(0)
  })

  it('cancels the pending animation when the scope is disposed', () => {
    const { drawer, scope } = fixture

    drawer.openDrawer()
    vi.advanceTimersToNextFrame()
    const position = drawer.swipeDrawerState.currentPosition

    scope.stop()
    vi.advanceTimersToNextFrame()

    expect(drawer.swipeDrawerState.currentPosition).toBe(position)
  })
})
