import { computed, nextTick, ref } from 'vue'

import { shallowMount } from '@vue/test-utils'
import { createPinia } from 'pinia'

import UserList from '/@/components/Main/MainView/QallView/UserList.vue'

const qall = vi.hoisted(() => ({ value: {} as Record<string, unknown> }))
vi.mock('/@/composables/qall/useQall', () => ({
  useQall: () => qall.value
}))
vi.mock('/@/composables/qall/useLiveKitSDK', () => ({}))

const track = (trackSid: string, kind: string) => ({
  isRemote: true,
  identity: 'user_device',
  userId: 'user',
  trackPublication: { trackSid, kind }
})
const video = track('TR_v', 'video')
const audio = track('TR_a', 'audio')

describe('UserList', () => {
  it('keeps the audio of the enlarged screen share after coming back', async () => {
    const disconnect = vi.fn()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe = vi.fn()
        unobserve = vi.fn()
        disconnect = disconnect
      }
    )
    const tracksMap = ref(
      new Map([
        ['TR_v', video],
        ['TR_a', audio]
      ])
    )
    const selectedSid = ref<string>()
    qall.value = {
      tracksMap,
      cardTracksMap: ref(new Map([['TR_v', video]])),
      screenShareTrackSidMap: ref(new Map([['TR_v', 'TR_a']])),
      selectedSid,
      selectedTrack: computed(() =>
        tracksMap.value.get(selectedSid.value ?? '')
      )
    }
    const mountList = () =>
      shallowMount(UserList, { global: { plugins: [createPinia()] } })
    const list = mountList()
    await list.find('[class*="smallCard"]').trigger('click')
    // 別のチャンネルに移ると、この画面は作り直される
    list.unmount()
    expect(disconnect).toHaveBeenCalledOnce()

    const back = mountList()
    await nextTick()

    const [large] = back.findAllComponents({ name: 'ScreenShareComponent' })
    expect(large?.props('notMute')).toBe(true)
    expect(large?.props('audioTrackInfo')).toEqual(audio)

    // 大きいカードを押すと一覧に戻る
    await back.find('[class*="_largeCard_"]').trigger('click')
    expect(selectedSid.value).toBeUndefined()
    expect(back.findAll('[class*="smallCard"]')).toHaveLength(1)
  })
})
