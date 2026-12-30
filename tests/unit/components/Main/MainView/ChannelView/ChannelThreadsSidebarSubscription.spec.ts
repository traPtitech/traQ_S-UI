import {
  ThreadSubscriptionDefaultLevel,
  UserPermission
} from '@traptitech/traq'

import { nextTick, ref } from 'vue'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'

import boolAttr from '/@/bool-attr'
import ChannelThreadsSidebarSubscription from '/@/components/Main/MainView/ChannelView/ChannelSidebar/ChannelThreadsSidebar/ChannelThreadsSidebarSubscription.vue'
import AIcon from '/@/components/UI/AIcon.vue'
import LoadingSpinner from '/@/components/UI/LoadingSpinner.vue'

const detail = ref<{ permissions: UserPermission[] }>({ permissions: [] })
const loadState = ref<'loading' | 'ready' | 'error'>('loading')
const savingChannelIds = ref(new Set<string>())
const level = ref<ThreadSubscriptionDefaultLevel>(
  ThreadSubscriptionDefaultLevel.inherit
)
const fetchDefaults = vi.fn<() => Promise<void>>()
const saveDefault =
  vi.fn<
    (channelId: string, level: ThreadSubscriptionDefaultLevel) => Promise<void>
  >()
const addErrorToast = vi.fn()

vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ detail })
}))
vi.mock('/@/store/domain/subscription', () => ({
  useSubscriptionStore: () => ({
    threadSubscriptionDefaultLoadState: loadState,
    savingThreadSubscriptionDefaults: savingChannelIds,
    fetchThreadSubscriptionDefaults: fetchDefaults,
    getThreadSubscriptionDefaultLevel: () => level.value,
    saveThreadSubscriptionDefaultLevel: saveDefault
  })
}))
vi.mock('/@/store/ui/toast', () => ({
  useToastStore: () => ({ addErrorToast })
}))

enableAutoUnmount(afterEach)

beforeEach(() => {
  detail.value = { permissions: [UserPermission.EditChannelSubscription] }
  loadState.value = 'loading'
  savingChannelIds.value.clear()
  level.value = ThreadSubscriptionDefaultLevel.inherit
  fetchDefaults.mockReset().mockResolvedValue(undefined)
  saveDefault.mockReset().mockResolvedValue(undefined)
  addErrorToast.mockClear()
})

const mountSetting = () =>
  mount(ChannelThreadsSidebarSubscription, {
    attachTo: document.body,
    global: { plugins: [boolAttr] },
    props: { channelId: 'parent' }
  })

test('uses the same control for loading and failure, and retries when reopened', async () => {
  const setting = mountSetting()
  const button = setting.get('button')
  expect(button.element.parentElement).toBe(setting.get('h2').element)
  expect(button.element.disabled).toBe(true)
  expect(button.attributes('aria-label')).toContain('読み込み中')
  expect(setting.findComponent(LoadingSpinner).exists()).toBe(true)

  loadState.value = 'error'
  await nextTick()
  expect(setting.findAll('button')).toHaveLength(1)
  expect(setting.get('button').element).toBe(button.element)
  expect(button.element.disabled).toBe(true)
  expect(setting.findComponent(LoadingSpinner).exists()).toBe(false)
  expect(setting.findComponent(AIcon).exists()).toBe(false)
  expect(addErrorToast).toHaveBeenCalledExactlyOnceWith(
    'デフォルトの通知設定を取得できませんでした'
  )
  await button.trigger('click')
  expect(saveDefault).not.toHaveBeenCalled()
  expect(fetchDefaults).not.toHaveBeenCalled()

  setting.unmount()
  fetchDefaults.mockImplementationOnce(async () => {
    loadState.value = 'ready'
  })
  const reopened = mountSetting()
  await flushPromises()

  expect(fetchDefaults).toHaveBeenCalledTimes(1)
  expect(reopened.get('button').element.disabled).toBe(false)
  expect(reopened.get('button').attributes('aria-label')).toContain('引き継ぐ')
})

test('shows the current setting but prevents saving without permission', async () => {
  loadState.value = 'ready'
  detail.value = { permissions: [] }
  const setting = mountSetting()

  expect(setting.get('button').element.disabled).toBe(true)
  expect(setting.findComponent(AIcon).exists()).toBe(true)
  await setting.get('button').trigger('click')
  await setting.getComponent(AIcon).trigger('click')
  expect(saveDefault).not.toHaveBeenCalled()
})

test('keeps focus and blocks repeated clicks during a save', async () => {
  loadState.value = 'ready'
  const response = Promise.withResolvers<void>()
  saveDefault.mockImplementationOnce(async (channelId, nextLevel) => {
    savingChannelIds.value.add(channelId)
    try {
      await response.promise
      level.value = nextLevel
    } finally {
      savingChannelIds.value.delete(channelId)
    }
  })
  const setting = mountSetting()
  const button = setting.get('button')
  button.element.focus()
  await button.trigger('click')

  expect(button.element.disabled).toBe(false)
  expect(button.attributes('aria-disabled')).toBe('true')
  expect(button.attributes('aria-label')).toContain('引き継ぐ')
  expect(document.activeElement).toBe(button.element)

  await button.trigger('click')
  await button.get('span').trigger('click')
  await setting.getComponent(AIcon).trigger('click')
  expect(saveDefault).toHaveBeenCalledExactlyOnceWith(
    'parent',
    ThreadSubscriptionDefaultLevel.none
  )

  response.resolve()
  await flushPromises()
  expect(setting.get('button').element).toBe(button.element)
  expect(button.attributes('aria-disabled')).toBeUndefined()
  expect(button.attributes('aria-label')).toContain('なし')
  expect(document.activeElement).toBe(button.element)
})

test('saves once from the label or icon and retains the setting on failure', async () => {
  loadState.value = 'ready'
  saveDefault.mockRejectedValueOnce(new Error('network'))
  const setting = mountSetting()

  const button = setting.get('button')
  await button.get('span').trigger('click')
  await flushPromises()
  expect(saveDefault).toHaveBeenCalledTimes(1)
  expect(addErrorToast).toHaveBeenCalledExactlyOnceWith(
    'デフォルトの通知設定を保存できませんでした'
  )
  expect(button.attributes('aria-label')).toContain('引き継ぐ')

  await setting.getComponent(AIcon).trigger('click')
  expect(saveDefault).toHaveBeenCalledTimes(2)
})
