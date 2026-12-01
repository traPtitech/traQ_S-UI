<template>
  <PrimaryViewFrame :is-ready="isReady">
    <template #header>
      <ThreadHeader :channel-id="parentChannelId" hide-tools>
        <template #current>
          <span v-if="isEditingName" :class="$style.nameEditor">
            <bdi aria-hidden="true" :class="$style.nameSizer">{{
              nameDraft || title
            }}</bdi>
            <input
              ref="nameInput"
              :value="nameDraft"
              aria-label="スレッド名"
              :class="$style.nameInput"
              @blur="saveName"
              @input="updateNameDraft"
              @keydown.enter="onNameEnter"
              @keydown.esc.prevent="isEditingName = false"
            />
          </span>
          <button
            v-else
            type="button"
            aria-label="スレッド名を編集"
            :class="$style.nameButton"
            :disabled="isCreating || !!createdThread"
            @click="editName"
          >
            <bdi>{{ title }}</bdi>
          </button>
        </template>
      </ThreadHeader>
    </template>
    <ChannelViewContent
      :channel-id="inputKey"
      :pinned-messages="[]"
      :typing-users="[]"
    >
      <div :class="$style.content">
        <MessagesScroller
          :message-ids="[]"
          is-reached-end
          is-reached-latest
          last-loading-direction="latest"
        />
        <MessageInput
          ref="messageInput"
          :channel-id="inputKey"
          :typing-users="[]"
          :show-to-new-message-button="false"
          :resolve-post-channel-id="resolvePostChannelId"
          @posted="openThread"
        />
      </div>
    </ChannelViewContent>
  </PrimaryViewFrame>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onScopeDispose,
  ref,
  useId,
  watch,
  watchEffect
} from 'vue'
import { useRouter } from 'vue-router'

import { isAxiosError } from 'axios'

import useMessageInputState from '/@/composables/messageInputState/useMessageInputState'
import useChannelPath from '/@/composables/useChannelPath'
import apis from '/@/lib/apis'
import { getFullDayWithTimeString, getSecondsString } from '/@/lib/basic/date'
import { constructChannelPath } from '/@/router'
import { useMessagesStore } from '/@/store/entities/messages'
import { useThreadsStore } from '/@/store/entities/threads'
import { useMainViewStore } from '/@/store/ui/mainView'
import {
  createDefaultValue,
  useMessageInputStateStore
} from '/@/store/ui/messageInputStateStore'
import type { ChannelId, MessageId, ThreadChannelId } from '/@/types/entity-ids'

import ChannelViewContent from '../ChannelView/ChannelViewContent/ChannelViewContent.vue'
import MessageInput from '../MessageInput/MessageInput.vue'
import MessagesScroller from '../MessagesScroller/MessagesScroller.vue'
import PrimaryViewFrame from '../PrimaryViewFrame.vue'
import ThreadHeader from './ThreadHeader/ThreadHeader.vue'

const props = defineProps<{
  isReady: boolean
  parentChannelId: ChannelId
  parentMessageId: MessageId
}>()

const openedAt = new Date()
const timestamp = getFullDayWithTimeString(openedAt).replaceAll('/', '-')
const defaultName = `新しいスレッド ${timestamp}:${getSecondsString(openedAt)}`
// スレッド名には入力の1行目を使う。
// DBで名前の重複を判定する範囲に合わせて、先頭191文字までに収める。
const normalizeName = (text: string) => {
  const firstLine = text.split(/\r\n|[\r\n]/, 1)[0] ?? ''
  return (
    Array.from(firstLine.trim()).slice(0, 191).join('').trimEnd() || defaultName
  )
}

const inputKey = `thread-draft:${useId()}` as const
const { state } = useMessageInputState(inputKey)
const { setStore } = useMessageInputStateStore()
const { primaryView } = useMainViewStore()
const { fetchMessage, messagesMap } = useMessagesStore()
const { fetchThread, threadsMap, trackThreadDraft } = useThreadsStore()
const { channelIdToPathString } = useChannelPath()
const router = useRouter()
const draftRoute = router.currentRoute.value
const draftView = primaryView.value

const customName = ref<string>()
const nameDraft = ref('')
const isEditingName = ref(false)
const isCreating = ref(false)
const createdThread = ref<{ id: ThreadChannelId; name: string }>()
const nameInput = ref<HTMLInputElement>()
const messageInput = ref<InstanceType<typeof MessageInput>>()
const title = computed(
  () =>
    createdThread.value?.name ?? normalizeName(customName.value ?? state.text)
)
const editableName = computed(() =>
  customName.value === undefined || title.value === defaultName
    ? ''
    : title.value
)

watchEffect(() => {
  if (primaryView.value !== draftView || draftView.type !== 'thread-draft')
    return
  draftView.title =
    isEditingName.value && nameDraft.value.trim()
      ? normalizeName(nameDraft.value)
      : title.value
})

const editName = async () => {
  nameDraft.value = editableName.value
  isEditingName.value = true
  await nextTick()
  nameInput.value?.focus()
  nameInput.value?.select()
}

const saveName = () => {
  if (!isEditingName.value) return
  isEditingName.value = false
  if (nameDraft.value !== editableName.value) customName.value = nameDraft.value
}

const updateNameDraft = () => {
  if (nameInput.value) nameDraft.value = nameInput.value.value
}

const onNameEnter = (event: KeyboardEvent) => {
  if (event.isComposing) return
  event.preventDefault()
  saveName()
}

onScopeDispose(() => setStore(inputKey, createDefaultValue()))

const resolvePostChannelId = async (text: string) => {
  if (createdThread.value) return createdThread.value.id

  saveName()
  isCreating.value = true
  const parentMessageId = props.parentMessageId
  try {
    const { data } = await apis.createThread({
      parentMessageId,
      name: normalizeName(customName.value ?? text)
    })
    createdThread.value = data
    const message = messagesMap.value.get(parentMessageId)
    if (message) {
      messagesMap.value.set(parentMessageId, { ...message, threadId: data.id })
    }
    return data.id
  } catch (error) {
    if (!isAxiosError(error) || error.response?.status !== 409) throw error

    // 別のクライアントで同じメッセージのスレッドが作られていた場合はそのスレッドに投稿する。
    const { threadId } = await fetchMessage({
      messageId: parentMessageId,
      ignoreCache: true
    })
    if (!threadId) throw error
    const thread = await fetchThread(threadId)
    if (!thread) throw error
    createdThread.value = thread
    return thread.id
  } finally {
    isCreating.value = false
  }
}

const isCurrentDraft = () =>
  primaryView.value === draftView && router.currentRoute.value === draftRoute

const navigateToThread = (threadId: ThreadChannelId) => {
  const parentPath = channelIdToPathString(props.parentChannelId)
  void router.replace(
    constructChannelPath(parentPath ? `${parentPath}/${threadId}` : threadId)
  )
}

const openThread = () => {
  if (createdThread.value && isCurrentDraft()) {
    navigateToThread(createdThread.value.id)
  }
}

onScopeDispose(trackThreadDraft(props.parentChannelId, props.parentMessageId))

const existingThreadId = computed(
  () =>
    messagesMap.value.get(props.parentMessageId)?.threadId ??
    [...threadsMap.value.values()].find(
      thread =>
        thread.parentMessageId === props.parentMessageId &&
        thread.parentId === props.parentChannelId
    )?.id
)

watch(
  [existingThreadId, () => messageInput.value?.isPosting ?? false],
  ([threadId, isPosting]) => {
    if (!threadId || isPosting || createdThread.value || !isCurrentDraft())
      return

    const message = messagesMap.value.get(props.parentMessageId)
    if (message && !message.threadId) {
      messagesMap.value.set(message.id, { ...message, threadId })
    }

    if (state.text !== '' || state.attachments.length > 0) {
      setStore(threadId, {
        text: state.text,
        attachments: [...state.attachments]
      })
    }
    navigateToThread(threadId)
  },
  { immediate: true }
)
</script>

<style lang="scss" module>
.content {
  display: flex;
  flex-direction: column;
  flex: 1 1;
  min-width: 0;
  height: 100%;
}
.nameButton,
.nameInput {
  @include color-ui-primary;
  font: inherit;
}
.nameButton {
  cursor: pointer;
}
.nameEditor {
  position: relative;
  display: inline-block;
  padding-inline-end: 2px;
}
.nameSizer {
  visibility: hidden;
  white-space: pre;
}
.nameInput {
  position: absolute;
  inset: 0;
  width: 100%;
  min-width: 0;
  padding: 0;
  background: transparent;
}
</style>
