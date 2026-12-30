import axios from 'axios'
import { createPinia, disposePinia } from 'pinia'

import { useChannelsStore } from '/@/store/entities/channels'

vi.mock('/@/lib/websocket', () => ({
  wsListener: { on: vi.fn() }
}))

test('requests and initializes public and DM channels together', async () => {
  const pinia = createPinia()
  onTestFinished(() => disposePinia(pinia))

  const channel = { id: 'general' }
  const dm = { id: 'dm', userId: 'user' }
  const request = vi.spyOn(axios, 'request').mockResolvedValue({
    data: { public: [channel], dm: [dm] }
  })
  onTestFinished(() => {
    request.mockRestore()
  })

  const store = useChannelsStore(pinia)
  await store.fetchChannels()

  expect(request).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ url: '/api/v3/channels?include-dm=true' })
  )
  expect(store.channelsMap.value.get(channel.id)).toEqual(channel)
  expect(store.dmChannelsMap.value.get(dm.id)).toEqual(dm)
  expect(store.bothChannelsMapFetched.value).toBe(true)
})
