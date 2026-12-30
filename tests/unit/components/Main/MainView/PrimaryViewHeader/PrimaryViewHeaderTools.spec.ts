import { nextTick } from 'vue'

import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'

import boolAttr from '/@/bool-attr'
import ChannelHeaderTools from '/@/components/Main/MainView/ChannelView/ChannelHeader/ChannelHeaderTools.vue'
import useChannelState from '/@/components/Main/MainView/ChannelView/ChannelHeader/composables/useChannelState'
import ThreadHeaderTools from '/@/components/Main/MainView/ThreadView/ThreadHeader/ThreadHeaderTools.vue'
import ThreadHeaderToolsMenu from '/@/components/Main/MainView/ThreadView/ThreadHeader/ThreadHeaderToolsMenu.vue'
import { useQall } from '/@/composables/qall/useQall'
import useChannelSubscriptionState from '/@/composables/subscription/useChannelSubscriptionState'
import useResponsive from '/@/composables/useResponsive'
import apis from '/@/lib/apis'

vi.mock('/@/composables/useResponsive', async () => {
  const { ref } = await import('vue')
  const isMobile = ref(false)
  return { default: () => ({ isMobile }) }
})
vi.mock('/@/store/ui/mainView', async () => {
  const { ref } = await import('vue')
  return { useMainViewStore: () => ({ headerStyle: ref('default') }) }
})
vi.mock('/@/store/ui/modal', async () => {
  const { ref } = await import('vue')
  return {
    useModalStore: () => ({ shouldShowModal: ref(false), pushModal })
  }
})
const { pushModal, openCommandPalette, copyText, saveThread } = vi.hoisted(
  () => ({
    pushModal: vi.fn(),
    openCommandPalette: vi.fn(),
    copyText: vi.fn(),
    saveThread: vi.fn()
  })
)
vi.mock('/@/store/app/commandPalette', () => ({
  useCommandPalette: () => ({ openCommandPalette })
}))
vi.mock('/@/composables/toast/useCopyText', () => ({
  default: () => ({ copyText })
}))
vi.mock('/@/composables/useChannelPath', () => ({
  default: () => ({
    channelIdToPathString: (_id: string, hashed = false) =>
      `${hashed ? '#' : ''}parent/議題 [補足]\\共有\n*決定*`
  })
}))
vi.mock('/@/composables/channels/useThreadEdit', async () => {
  const { ref } = await import('vue')
  return {
    default: () => ({
      thread: ref({ archived: false }),
      hasEditPermission: ref(true),
      isParentArchived: ref(false),
      canEdit: ref(true),
      isSaving: ref(false),
      save: saveThread
    })
  }
})
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addErrorToast: vi.fn() })
}))
vi.mock('/@/composables/qall/useQall', async () => {
  const { ref } = await import('vue')
  const state = { joinQall: vi.fn(), callingChannel: ref(undefined) }
  return { useQall: () => state }
})
vi.mock('/@/composables/subscription/useChannelSubscriptionState', async () => {
  const { ChannelSubscribeLevel } = await import('@traptitech/traq')
  const { ref } = await import('vue')
  const state = {
    currentChannelSubscription: ref(ChannelSubscribeLevel.none),
    changeToNextSubscriptionLevel: vi.fn()
  }
  return { default: () => state }
})
vi.mock(
  '/@/components/Main/MainView/ChannelView/ChannelHeader/composables/useChannelState',
  async () => {
    const { reactive } = await import('vue')
    const channelState = reactive({
      starred: false,
      forced: false,
      archived: false
    })
    return { default: () => ({ channelState }) }
  }
)
vi.mock(
  '/@/components/Main/MainView/ChannelView/ChannelHeader/ChannelHeaderToolsMenu.vue',
  () => ({
    default: {
      emits: ['clickItem'],
      template:
        '<button data-testid="channel-menu-item" @click="$emit(\'clickItem\')">チャンネル操作</button>'
    }
  })
)
vi.mock('/@/lib/apis', () => ({
  embeddingOrigin: 'https://example.com',
  default: {
    addMyStar: vi.fn().mockResolvedValue(undefined),
    removeMyStar: vi.fn().mockResolvedValue(undefined)
  }
}))
vi.mock('/@/composables/subscription/useThreadSubscriptionState', async () => {
  const { ref } = await import('vue')
  const level = ref(-1)
  const state = {
    level,
    loadState: ref('ready'),
    disabled: ref(false),
    save: vi.fn((value: number) => {
      level.value = value
    })
  }
  return {
    default: () => state,
    threadSubscriptionLevels: [-1, 0, 1, 2]
  }
})

const { isMobile } = useResponsive()
const { channelState } = useChannelState({ channelId: 'channel-a' })
const wrappers: VueWrapper[] = []
const global = { plugins: [boolAttr], stubs: { AIcon: true } }

const mountChannelTools = () => {
  const wrapper = mount(ChannelHeaderTools, {
    props: { channelId: 'channel-a' },
    attachTo: document.body,
    global
  })
  wrappers.push(wrapper)
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  isMobile.value = false
  channelState.starred = false
  channelState.forced = false
  window.traQConfig = { ...window.traQConfig, enableSearch: false }
})
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  document.body.innerHTML = ''
})

describe('ChannelHeaderTools integration', () => {
  it('keeps channel notification and favorite operations connected to their handlers', async () => {
    const wrapper = mountChannelTools()
    const { changeToNextSubscriptionLevel } = useChannelSubscriptionState(
      () => 'channel-a'
    )
    await wrapper.get('[aria-label="未購読チャンネル"]').trigger('click')
    expect(changeToNextSubscriptionLevel).toHaveBeenCalledOnce()

    await wrapper.get('[aria-label="お気に入りに追加する"]').trigger('click')
    expect(apis.addMyStar).toHaveBeenCalledWith({ channelId: 'channel-a' })

    channelState.starred = true
    await nextTick()
    await wrapper.get('[aria-label="お気に入りから外す"]').trigger('click')
    expect(apis.removeMyStar).toHaveBeenCalledWith('channel-a')

    await wrapper.setProps({ channelId: 'channel-b' })
    await wrapper.get('[aria-label="お気に入りから外す"]').trigger('click')
    expect(apis.removeMyStar).toHaveBeenLastCalledWith('channel-b')
  })

  it('keeps forced channel notifications disabled', async () => {
    channelState.forced = true
    const wrapper = mountChannelTools()
    const { changeToNextSubscriptionLevel } = useChannelSubscriptionState(
      () => 'channel-a'
    )
    await wrapper.get('[aria-label="強制通知チャンネル"]').trigger('click')
    await wrapper
      .get('[aria-label="強制通知チャンネル"]')
      .trigger('keydown', { key: 'Enter' })
    expect(changeToNextSubscriptionLevel).not.toHaveBeenCalled()
  })

  it('keeps Qall and the channel menu in their slots', async () => {
    const wrapper = mountChannelTools()
    await wrapper.get('[title="Qallボタン"]').trigger('click')
    expect(useQall().joinQall).toHaveBeenCalledWith('channel-a')

    await wrapper.get('[aria-label="その他"]').trigger('click')
    await wrapper.get('[data-testid="channel-menu-item"]').trigger('click')
    expect(wrapper.find('[data-testid="channel-menu-item"]').exists()).toBe(
      false
    )

    isMobile.value = true
    await nextTick()
    expect(wrapper.find('[title="Qallボタン"]').exists()).toBe(false)
    expect(wrapper.findAll('[role="button"]')).toHaveLength(2)
  })
})

describe('ThreadHeaderTools integration', () => {
  it('shows only notification and more for threads on desktop and mobile', async () => {
    const wrapper = mount(ThreadHeaderTools, {
      props: { channelId: 'thread-a' },
      attachTo: document.body,
      global
    })
    wrappers.push(wrapper)
    await wrapper.get('[aria-label="継承"]').trigger('click')
    expect(wrapper.find('[aria-label="なし"]').exists()).toBe(true)

    for (const mobile of [false, true]) {
      isMobile.value = mobile
      await nextTick()
      expect(wrapper.findAll('[role="button"]')).toHaveLength(2)
      expect(wrapper.find('[aria-pressed]').exists()).toBe(false)
      await wrapper.get('[aria-label="その他"]').trigger('click')
      const items = wrapper.findAll('[role="menuitem"]')
      expect(items.map(item => item.text())).toEqual([
        '通知設定',
        'スレッドリンクをコピー',
        '名前を変更',
        'アーカイブ'
      ])
      await items[0]?.trigger('click')
      expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    }
    expect(pushModal).toHaveBeenCalledWith({
      type: 'notification',
      channelId: 'thread-a',
      isThread: true
    })
    expect(wrapper.emitted('clickMore')).toHaveLength(2)
    expect(apis.addMyStar).not.toHaveBeenCalled()
    expect(apis.removeMyStar).not.toHaveBeenCalled()
  })

  it('dispatches each remaining menu action and restores focus on Escape', async () => {
    window.traQConfig = { ...window.traQConfig, enableSearch: true }
    const threadId = '10000000-0000-4000-8000-000000000001'
    const wrapper = mount(ThreadHeaderTools, {
      props: { channelId: threadId },
      attachTo: document.body,
      global
    })
    wrappers.push(wrapper)
    const trigger = wrapper.get('[aria-label="その他"]')
    const select = async (label: string) => {
      await trigger.trigger('click')
      const item = wrapper
        .findAll('[role="menuitem"]')
        .find(item => item.text() === label)
      if (!item) throw new Error(`Missing menu item: ${label}`)
      await item.trigger('click')
    }
    await trigger.trigger('click')
    await wrapper.get('[role="menuitem"]').trigger('click')
    expect(document.activeElement).toBe(trigger.element)
    expect(pushModal).toHaveBeenCalledWith({
      type: 'notification',
      channelId: threadId,
      isThread: true
    })
    await select('スレッド内検索')
    expect(openCommandPalette).toHaveBeenCalledWith('search', {
      initialInput: `in:#${threadId} `,
      resetSearch: true
    })
    await select('スレッドリンクをコピー')
    expect(copyText).toHaveBeenCalledWith(
      String.raw`[#parent/議題 \[補足\]\\共有 \*決定\*](https://example.com/channels/${threadId})`,
      'スレッドリンク'
    )
    await select('名前を変更')
    expect(pushModal).toHaveBeenCalledWith({
      type: 'thread-name',
      channelId: threadId,
      entryId: expect.any(String)
    })
    const firstEntryId = pushModal.mock.lastCall?.[0]?.entryId
    await select('名前を変更')
    expect(pushModal.mock.lastCall?.[0]?.entryId).not.toBe(firstEntryId)
    await select('アーカイブ')
    expect(saveThread).toHaveBeenCalledWith({ archived: true })

    await trigger.trigger('keydown', { key: 'Enter' })
    const items = wrapper.findAll('[role="menuitem"]')
    expect(document.activeElement).toBe(items[0]?.element)
    await items[0]?.trigger('keydown', { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[1]?.element)
    await items[1]?.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)

    for (const shiftKey of [false, true]) {
      await trigger.trigger('keydown', { key: 'Enter' })
      const firstItem = wrapper.get('[role="menuitem"]')
      expect(firstItem.attributes('tabindex')).toBe('-1')
      await firstItem.trigger('keydown', { key: 'Tab', shiftKey })
      expect(wrapper.find('[role="menu"]').exists()).toBe(false)
      expect(document.activeElement).toBe(trigger.element)
    }
  })
})

describe('ThreadHeaderToolsMenu', () => {
  it('shows the design items and respects search and archive display states', async () => {
    const wrapper = mount(ThreadHeaderToolsMenu, {
      props: { hasEditPermission: true },
      attachTo: document.body,
      global
    })
    wrappers.push(wrapper)
    expect(
      wrapper.findAll('[role="menuitem"]').map(item => item.text())
    ).toEqual([
      '通知設定',
      'スレッド内検索',
      'スレッドリンクをコピー',
      '名前を変更',
      'アーカイブ'
    ])
    expect(document.activeElement).toBe(
      wrapper.get('[role="menuitem"]').element
    )

    await wrapper.setProps({ showSearch: false, isArchived: true })
    expect(wrapper.text()).not.toContain('スレッド内検索')
    expect(wrapper.text()).toContain('アーカイブ解除')

    await wrapper.setProps({ isParentArchived: true })
    expect(wrapper.text()).not.toContain('アーカイブ解除')
    const rename = wrapper
      .findAll('[role="menuitem"]')
      .find(item => item.text().includes('名前を変更'))
    expect(rename?.attributes('aria-disabled')).toBe('true')
    await rename?.trigger('click')
    expect(wrapper.emitted('rename')).toBeUndefined()
    await wrapper.get('[role="menuitem"]').trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('openNotification')).toHaveLength(1)

    await wrapper.setProps({ hasEditPermission: false })
    expect(wrapper.text()).not.toContain('名前を変更')
  })
})
