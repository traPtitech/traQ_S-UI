<script setup lang="ts">
import { nextTick, ref, useTemplateRef } from 'vue'

import { useQall } from '/@/composables/qall/useQall'
import useMittListener from '/@/composables/utils/useMittListener'
import { messageMitt } from '/@/store/entities/messages'

import DanmakuComment from './DanmakuComment.vue'
import DanmakuStamp from './DanmakuStamp.vue'
import { useStampConfetti } from './useStampConfetti'

const { callingChannel, qallMitt } = useQall()

const comments = ref<{ id: string; markdown: string }[]>([])
const stamps = ref<{ id: string; stampId: string }[]>([])
const danmakuContainer = useTemplateRef<HTMLDivElement>('danmakuContainer')
const confettiLayer = useTemplateRef<HTMLDivElement>('confettiLayer')

const { showStampConfetti } = useStampConfetti(danmakuContainer, confettiLayer)

useMittListener(messageMitt, 'addMessage', ({ message }) => {
  if (message.channelId !== callingChannel.value) return

  comments.value.push({
    id: message.id,
    markdown: message.content
  })
  setTimeout(() => {
    comments.value = comments.value.filter(v => v.id !== message.id)
  }, 6000)
})

useMittListener(messageMitt, 'deleteMessage', messageId => {
  comments.value = comments.value.filter(v => v.id !== messageId)
})

useMittListener(messageMitt, 'updateMessage', async message => {
  if (message.channelId !== callingChannel.value) return
  comments.value = comments.value.filter(v => v.id !== message.id)
  await nextTick()
  comments.value.push({
    id: message.id,
    markdown: message.content
  })
  setTimeout(() => {
    comments.value = comments.value.filter(v => v.id !== message.id)
  }, 6000)
})

useMittListener(qallMitt, 'pushStamp', stamp => {
  stamps.value.push({
    id: Math.random().toString(36).substring(2, 15),
    stampId: stamp
  })
  setTimeout(() => {
    stamps.value.shift()
  }, 1400)

  if (Math.random() < 0.005) showStampConfetti(stamp)
})
</script>

<template>
  <div ref="danmakuContainer" :class="$style.danmakuContainer">
    <DanmakuComment
      v-for="comment in comments"
      :key="comment.id"
      :markdown="comment.markdown"
    />
    <DanmakuStamp
      v-for="stamp in stamps"
      :key="stamp.id"
      :stamp-id="stamp.stampId"
    />
  </div>
  <teleport to="body">
    <div ref="confettiLayer" :class="$style.confettiLayer" aria-hidden="true" />
  </teleport>
</template>

<style lang="scss" module>
.danmakuContainer {
  pointer-events: none;
  width: 100%;
  height: 100%;
  position: absolute;
  bottom: 0;
  left: 0;
  overflow: hidden; /* 領域外のコメントを隠す */
}

.confettiLayer {
  position: fixed;
  inset: 0;
  z-index: $z-index-danmaku-confetti;
  overflow: hidden;
  pointer-events: none;

  img {
    position: absolute;
    top: 0;
    left: 0;
    width: 48px;
    height: 48px;
    object-fit: contain;
    translate: -50% -50%;
  }
}
</style>
