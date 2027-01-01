import { File } from 'node:buffer'

import { effectScope, nextTick } from 'vue'

import { IDBFactory } from 'fake-indexeddb'
import { get, set } from 'idb-keyval'
import { createPinia, setActivePinia } from 'pinia'
import { assert, vi } from 'vitest'

import useMessageInputState from '/@/composables/messageInputState/useMessageInputState'
import useMessageInputStateStatic from '/@/composables/messageInputState/useMessageInputStateStatic'
import { key, storeName } from '/@/composables/storage/useIndexedDbValue'
import { rootChannelId } from '/@/lib/channelTree'
import type { NormalizedChannel } from '/@/lib/channelTree'
import { createStore } from '/@/lib/storage/indexedDb'
import { useChannelsStore } from '/@/store/entities/channels'
import type {
  MessageInputState,
  VirtualChannelId
} from '/@/store/ui/messageInputStateStore'
import {
  threadDraftInputKey,
  useMessageInputStateStore
} from '/@/store/ui/messageInputStateStore'
import type { ChannelId } from '/@/types/entity-ids'

describe('useMessageInputStateStore', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    const pinia = createPinia()
    setActivePinia(pinia)
    useChannelsStore(pinia)
    await useMessageInputStateStore(pinia).restoringPromise
  })

  afterEach(() => vi.unstubAllGlobals())

  it('keeps normal channel inputs visible as drafts', () => {
    const store = useMessageInputStateStore()

    store.setStore(channelId, messageInputState('draft'))

    expect(store.getStore(channelId)).toEqual(messageInputState('draft'))
    expect(store.inputChannels.value).toEqual([
      [channelId, messageInputState('draft')]
    ])
    expect(store.hasInputChannel.value).toBe(true)
  })

  it('removes normal channel inputs when they become empty', () => {
    const store = useMessageInputStateStore()

    store.setStore(channelId, messageInputState('draft'))
    store.setStore(channelId, messageInputState(''))

    expect(store.getStore(channelId)).toBeUndefined()
    expect(store.inputChannels.value).toEqual([])
    expect(store.hasInputChannel.value).toBe(false)
  })

  it('removes normal channel inputs when the channel is archived', async () => {
    const store = useMessageInputStateStore()
    const { channelsMap } = useChannelsStore()

    store.setStore(channelId, messageInputState('draft'))
    channelsMap.value.set(channelId, channel({ archived: false }))
    await nextTick()

    channelsMap.value.set(channelId, channel({ archived: true }))
    await nextTick()

    expect(store.getStore(channelId)).toBeUndefined()
    expect(store.inputChannels.value).toEqual([])
    expect(store.hasInputChannel.value).toBe(false)
  })

  it('keeps virtual channel inputs available but hidden from drafts', () => {
    const store = useMessageInputStateStore()

    store.setStore(virtualChannelId, messageInputState('shared text'))

    expect(store.getStore(virtualChannelId)).toEqual(
      messageInputState('shared text')
    )
    expect(store.inputChannels.value).toEqual([])
    expect(store.hasInputChannel.value).toBe(false)
  })

  it('separates virtual channel inputs from normal channel inputs', () => {
    const store = useMessageInputStateStore()

    store.setStore(channelId, messageInputState('draft'))
    store.setStore(virtualChannelId, messageInputState('shared text'))

    expect(store.getStore(channelId)).toEqual(messageInputState('draft'))
    expect(store.getStore(virtualChannelId)).toEqual(
      messageInputState('shared text')
    )
    expect(store.inputChannels.value).toEqual([
      [channelId, messageInputState('draft')]
    ])

    store.setStore(virtualChannelId, messageInputState(''))

    expect(store.getStore(channelId)).toEqual(messageInputState('draft'))
    expect(store.getStore(virtualChannelId)).toBeUndefined()
    expect(store.inputChannels.value).toEqual([
      [channelId, messageInputState('draft')]
    ])
  })

  it('lists an unfinished thread and restores its input after leaving the view', async () => {
    const store = useMessageInputStateStore()
    const parentMessageId = '22222222-2222-4222-8222-222222222222'
    const inputKey = threadDraftInputKey(channelId, parentMessageId)
    const attachment = {
      file: new File(['draft'], 'draft.txt'),
      type: 'file' as const
    }
    const scope = effectScope()
    const input = scope.run(() => useMessageInputState(inputKey))
    assert(input)
    input.state.text = 'first message'
    input.state.attachments.push(attachment)
    store.setThreadDraftName(parentMessageId, channelId, 'discussion')
    await nextTick()
    scope.stop()

    expect(store.hasInputChannel.value).toBe(true)
    expect(store.threadDrafts.value.get(parentMessageId)).toEqual({
      parentChannelId: channelId,
      customName: 'discussion',
      text: 'first message',
      attachments: [attachment]
    })
    expect(store.inputChannels.value).toEqual([])

    const reopened = effectScope()
    try {
      const restored = reopened.run(() => useMessageInputState(inputKey))
      assert(restored)
      expect(restored.state.text).toBe('first message')
      expect(restored.state.attachments).toEqual([attachment])
      useMessageInputStateStatic().getMessageInputState(inputKey).clearState()
      await nextTick()
      expect(store.hasInputChannel.value).toBe(false)
      expect(restored.state.text).toBe('')
    } finally {
      reopened.stop()
    }
  })

  it('moves an unfinished thread into an existing thread without losing its reply draft', () => {
    const store = useMessageInputStateStore()
    const parentMessageId = '22222222-2222-4222-8222-222222222222'
    const threadId = '33333333-3333-4333-8333-333333333333'
    store.setStore(threadId, messageInputState('reply draft'))
    store.setStore(
      threadDraftInputKey(channelId, parentMessageId),
      messageInputState('first message')
    )

    store.moveThreadDraft(parentMessageId, threadId)
    store.moveThreadDraft(parentMessageId, threadId)

    expect(store.threadDrafts.value.size).toBe(0)
    expect(store.getStore(threadId)?.text).toBe('reply draft\n\nfirst message')
  })

  it('keeps older channel drafts when saving and restoring a thread draft in IndexedDB', async () => {
    const db = createStore('store/ui/messageInputStateStore', storeName)
    const olderState = {
      messageInputState: new Map([
        [channelId, messageInputState('older draft')]
      ])
    }
    await set(key, olderState, db)
    const store = useMessageInputStateStore(createPinia())
    await store.restoringPromise
    const parentMessageId = '22222222-2222-4222-8222-222222222222'
    const inputKey = threadDraftInputKey(channelId, parentMessageId)
    const threadDraft = {
      text: 'first message',
      attachments: [
        { file: new File(['draft'], 'draft.txt'), type: 'file' as const }
      ],
      parentChannelId: channelId,
      customName: 'discussion'
    }
    store.setStore(inputKey, threadDraft)
    store.setThreadDraftName(parentMessageId, channelId, threadDraft.customName)

    await vi.waitFor(async () => {
      expect(await get(key, db)).toEqual({
        ...olderState,
        threadDrafts: new Map([[parentMessageId, threadDraft]])
      })
    })
    const reopened = useMessageInputStateStore(createPinia())
    await reopened.restoringPromise
    expect(reopened.getStore(inputKey)).toEqual(threadDraft)
    const attachment = reopened.getStore(inputKey)?.attachments[0]
    expect(attachment?.file.name).toBe('draft.txt')
    expect(await attachment?.file.text()).toBe('draft')
    expect(reopened.getStore(channelId)).toEqual(
      messageInputState('older draft')
    )
  })
})

const channelId = '11111111-1111-4111-8111-111111111111' as ChannelId
const virtualChannelId = 'share-target' satisfies VirtualChannelId

const messageInputState = (text: string): MessageInputState => ({
  text,
  attachments: []
})

const channel = ({ archived }: { archived: boolean }): NormalizedChannel => ({
  id: channelId,
  name: 'general',
  parentId: rootChannelId,
  archived,
  force: false,
  topic: '',
  children: []
})
