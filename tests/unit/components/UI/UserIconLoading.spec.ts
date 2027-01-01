import { h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, disposePinia, setActivePinia } from 'pinia'

import UserIcon from '/@/components/UI/UserIcon.vue'
import { useUsersStore } from '/@/store/entities/users'

const { getUser, getUsers } = vi.hoisted(() => ({
  getUser: vi.fn(),
  getUsers: vi.fn()
}))

vi.mock('/@/lib/apis', () => ({
  default: { getUser, getUsers },
  buildUserIconPath: (id: string) => '/' + id
}))
vi.mock('/@/lib/websocket', () => ({
  wsListener: { on: vi.fn(), off: vi.fn() }
}))
vi.mock('/@/store/ui/modal', () => ({ useModalStore: () => ({}) }))
vi.mock('/@/store/domain/me', () => ({
  useMeStore: () => ({ myId: { value: 'me' }, detail: { value: undefined } })
}))

const setup = () => {
  vi.resetAllMocks()
  const pinia = createPinia()
  setActivePinia(pinia)
  onTestFinished(() => disposePinia(pinia))

  return useUsersStore(pinia)
}

it('waits for list recovery before fetching only the missing authors', async () => {
  const store = setup()
  const users = Array.from({ length: 50 }, (_, index) => ({
    id: String(index)
  }))
  getUsers.mockRejectedValueOnce(new Error('offline'))
  getUser.mockImplementation(async (id: string) => ({ data: { id } }))
  const wrapper = mount({
    render: () => users.map(user => h(UserIcon, { userId: user.id }))
  })
  onTestFinished(() => wrapper.unmount())

  await expect(store.ensure()).rejects.toThrow('offline')
  await flushPromises()
  expect(getUser).not.toHaveBeenCalled()

  await store.ensureUser('direct')
  expect(getUser).toHaveBeenCalledExactlyOnceWith('direct')

  getUsers.mockResolvedValueOnce({ data: users.slice(1) })
  await store.refresh()
  await flushPromises()
  expect(getUser).toHaveBeenCalledTimes(2)
  expect(getUser).toHaveBeenLastCalledWith('0')
})

it('tracks the current author and keeps the fallback icon on a failed lookup', async () => {
  const store = setup()
  const wrapper = mount(UserIcon, {
    props: { userId: 'old', fallbackIconFileId: 'fallback' }
  })
  onTestFinished(() => wrapper.unmount())
  await wrapper.setProps({ userId: 'missing' })
  getUsers.mockResolvedValueOnce({
    data: [{ id: 'known', iconFileId: 'icon' }]
  })
  getUser.mockRejectedValueOnce(new Error('missing'))
  await store.ensure()
  await flushPromises()
  expect(getUser).toHaveBeenCalledExactlyOnceWith('missing')
  expect(wrapper.attributes('style')).toContain('/fallback')

  await wrapper.setProps({ userId: 'known' })
  expect(wrapper.attributes('style')).toContain('/icon')
  expect(getUser).toHaveBeenCalledOnce()
})
