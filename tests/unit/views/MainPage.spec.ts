import { nextTick, reactive, ref } from 'vue'

import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import boolAttr from '/@/bool-attr'
import MainPage from '/@/views/MainPage.vue'

const route = vi.hoisted(() => ({ state: {} as { view: string } }))
vi.mock('/@/views/composables/useRouteWatcher', () => ({
  default: () => ({
    routeWatcherState: route.state,
    triggerRouteParamChange: vi.fn()
  })
}))
vi.mock('/@/composables/useNotificationRegistration', () => ({
  useNotificationRegistration: () => ({ requestPermission: vi.fn() })
}))
vi.mock('/@/views/composables/useInitialFetch', () => ({ default: vi.fn() }))
vi.mock('/@/views/composables/useViewStateSender', () => ({ default: vi.fn() }))
vi.mock('/@/views/composables/useMainViewLayout', () => ({
  default: () => ({
    mainViewPosition: ref(0),
    sidebarPosition: ref(0),
    isNavAppeared: ref(false),
    isNavCompletelyAppeared: ref(false),
    isSidebarAppeared: ref(false),
    isSidebarCompletelyAppeared: ref(false),
    isMainViewActive: ref(true)
  })
}))
vi.mock('/@/components/Main/MainView/MainView.vue', () => ({
  default: { name: 'MainView', render: () => null }
}))
vi.mock('/@/components/Main/MainView/QallView/QallAudio.vue', () => ({
  default: { name: 'QallAudio', render: () => null }
}))
vi.mock('/@/components/Main/NavigationBar/NavigationBar.vue', () => ({
  default: { name: 'NavigationBar', render: () => null }
}))
vi.mock(
  '/@/components/Main/CommandPalette/CommandPaletteContainer.vue',
  () => ({
    default: { name: 'CommandPaletteContainer', render: () => null }
  })
)

describe('MainPage', () => {
  it('keeps playing the call while it shows that something was not found', async () => {
    route.state = reactive({ view: 'main' })
    window.traQConfig = {} as typeof window.traQConfig
    const wrapper = shallowMount(MainPage, {
      global: {
        plugins: [createPinia(), boolAttr],
        stubs: { MainViewFrame: false }
      }
    })
    const audio = wrapper.getComponent({ name: 'QallAudio' })
    expect(wrapper.findComponent({ name: 'MainView' }).exists()).toBe(true)

    route.state.view = 'not-found'
    await nextTick()

    expect(wrapper.findComponent({ name: 'MainView' }).exists()).toBe(false)
    expect(wrapper.getComponent({ name: 'QallAudio' }).vm).toBe(audio.vm)
    wrapper.unmount()
  })
})
