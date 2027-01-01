import { flushPromises } from '@vue/test-utils'
import axios from 'axios'
import { createPinia, disposePinia } from 'pinia'

import { rootChannelId } from '/@/lib/channelTree'
import { useChannelsStore } from '/@/store/entities/channels'
import { useThreadsStore } from '/@/store/entities/threads'

import { createThreadDetail } from '../../mocks/thread'

const wsListener = await vi.hoisted(async () => {
  const { default: mitt } = await import('mitt')
  return mitt<{ CHANNEL_UPDATED: { id: string } }>()
})
vi.mock('/@/lib/websocket', () => ({ wsListener }))

test('requests and initializes public and DM channels together', async () => {
  const pinia = createPinia()
  onTestFinished(() => disposePinia(pinia))

  const channel = { id: 'general', parentId: rootChannelId }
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

test('handles a failed thread refresh from CHANNEL_UPDATED', async () => {
  wsListener.all.clear()
  const pinia = createPinia()
  onTestFinished(() => disposePinia(pinia))
  useChannelsStore(pinia)
  const threads = useThreadsStore()
  const id = '10000000-0000-4000-8000-000000000001'
  threads.setThread(
    createThreadDetail({ id, parentId: 'parent', parentMessageId: 'message' })
  )
  const request = vi
    .spyOn(axios, 'request')
    .mockRejectedValue(new Error('offline'))
  onTestFinished(() => request.mockRestore())
  wsListener.emit('CHANNEL_UPDATED', { id })
  await flushPromises()
  expect(request).toHaveBeenCalledWith(
    expect.objectContaining({ url: '/api/v3/channels/' + id })
  )
  expect(threads.threadsMap.value.has(id)).toBe(true)
})
