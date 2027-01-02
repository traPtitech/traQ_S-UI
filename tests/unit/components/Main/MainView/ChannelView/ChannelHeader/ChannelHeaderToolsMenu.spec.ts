import { ref } from 'vue'

import { shallowMount } from '@vue/test-utils'

import boolAttr from '/@/bool-attr'
import ChannelHeaderToolsMenu from '/@/components/Main/MainView/ChannelView/ChannelHeader/ChannelHeaderToolsMenu.vue'
import PrimaryViewHeaderPopupFrame from '/@/components/Main/MainView/PrimaryViewHeader/PrimaryViewHeaderPopupFrame.vue'
import PrimaryViewHeaderPopupMenuItem from '/@/components/Main/MainView/PrimaryViewHeader/PrimaryViewHeaderPopupMenuItem.vue'

const callingChannel = ref('')
const rooms = ref<{ channel: { id: string } }[]>([])
vi.mock('/@/composables/qall/useQall', () => ({
  useQall: () => ({ joinQall: vi.fn(), callingChannel, rooms })
}))
vi.mock('/@/composables/useResponsive', () => ({
  default: () => ({ isMobile: ref(true) })
}))
vi.mock('/@/store/app/commandPalette', () => ({
  useCommandPalette: () => ({ openCommandPalette: vi.fn() })
}))
vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ detail: ref(undefined) })
}))
vi.mock(
  '/@/components/Main/MainView/ChannelView/ChannelHeader/composables/useChannelCreateModal',
  () => ({ default: () => ({}) })
)
vi.mock(
  '/@/components/Main/MainView/ChannelView/ChannelHeader/composables/useChannelManageModal',
  () => ({ default: () => ({}) })
)
vi.mock(
  '/@/components/Main/MainView/ChannelView/ChannelHeader/composables/useCopyChannelLink',
  () => ({ default: () => ({}) })
)
vi.mock(
  '/@/components/Main/MainView/ChannelView/ChannelHeader/composables/useNotificationModal',
  () => ({ default: () => ({}) })
)
vi.mock(
  '/@/components/Main/MainView/ChannelView/ChannelHeader/composables/useStarChannel',
  () => ({ default: () => ({}) })
)

const items = () =>
  shallowMount(ChannelHeaderToolsMenu, {
    props: { channelId: 'here' },
    global: {
      plugins: [boolAttr],
      stubs: { PrimaryViewHeaderPopupFrame }
    }
  })
    .findAllComponents(PrimaryViewHeaderPopupMenuItem)
    .map(item => item.props())
const webinarItem = () => items().find(i => i.label?.includes('ウェビナー'))

describe('ChannelHeaderToolsMenu', () => {
  beforeEach(() => {
    callingChannel.value = ''
    rooms.value = []
  })

  it('starts a webinar only where it does not leave or join another call', () => {
    expect(webinarItem()?.disabled).toBe(false)

    rooms.value = [{ channel: { id: 'other' } }]
    expect(webinarItem()?.disabled).toBe(false)

    rooms.value = [{ channel: { id: 'here' } }]
    expect(webinarItem()?.disabled).toBe(true)

    rooms.value = []
    callingChannel.value = 'other'
    expect(webinarItem()?.disabled).toBe(true)
  })

  it('tells that the button leaves the call while calling here', () => {
    expect(items().map(i => i.label)).toContain('Qallを開始')
    callingChannel.value = 'here'
    expect(items().map(i => i.label)).toContain('Qallから退出')
  })
})
