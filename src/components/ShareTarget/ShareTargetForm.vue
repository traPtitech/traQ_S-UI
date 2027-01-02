<template>
  <div :class="$style.container">
    <FormSelectorFilterable
      v-model="channelId"
      :class="$style.item"
      label="投稿先チャンネル"
      :options="channelOptions"
    />
    <ShareTargetMessageInput :class="[$style.item, $style.input]" />
    <div v-if="postReadiness === 'failed'" :class="$style.error" role="alert">
      送信に必要なデータを取得できませんでした
      <button type="button" @click="retryPreparation">再試行</button>
    </div>
    <FormButton
      :class="[$style.item, $style.button]"
      label="送信"
      :loading="isPosting"
      :disabled="!canPostMessage"
      @click="post"
    />
  </div>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue'

import usePostMessage from '/@/components/Main/MainView/MessageInput/composables/usePostMessage'
import FormButton from '/@/components/UI/FormButton.vue'
import FormSelectorFilterable from '/@/components/UI/FormSelectorFilterable.vue'
import useMessageInputState from '/@/composables/messageInputState/useMessageInputState'
import useChannelOptions from '/@/composables/useChannelOptions'
import { nilUuid } from '/@/lib/basic/uuid'
import { useMeStore } from '/@/store/domain/me'
import type { ChannelId } from '/@/types/entity-ids'

import ShareTargetMessageInput from './ShareTargetMessageInput.vue'

const props = defineProps<{
  defaultText: string
}>()

const emit = defineEmits<{
  (e: 'post'): void
}>()

const { detail } = useMeStore()
const homeChannelId = computed(() => detail.value?.homeChannel ?? nilUuid)

const { channelOptions } = useChannelOptions('-----')

const channelId = ref<ChannelId>(nilUuid)
watch(
  homeChannelId,
  newVal => {
    channelId.value = newVal
  },
  { immediate: true }
)

// FIXME: 親子関係なのにprovide-injectを乱用してるの微妙
const { state } = useMessageInputState('share-target')
watch(
  () => props.defaultText,
  newVal => {
    state.text = newVal
  },
  { immediate: true }
)
const {
  postMessage,
  isPosting,
  canPostMessage,
  postReadiness,
  retryPreparation
} = usePostMessage(channelId, 'share-target')
const post = async () => {
  const posted = await postMessage()
  if (posted) {
    emit('post')
  }
}
</script>

<style lang="scss" module>
.container {
  display: flex;
  padding: 16px;
  flex-direction: column;
}
.item {
  margin: 8px 0;
  &:first-child {
    margin-top: 0;
  }
  &:last-child {
    margin-bottom: 0;
  }
}
.input {
  flex: 1;
}

.error {
  @include size-body2;

  button {
    @include color-accent-primary;
    cursor: pointer;
    text-decoration: underline;
  }
}

.button {
  align-self: flex-end;
}
</style>
