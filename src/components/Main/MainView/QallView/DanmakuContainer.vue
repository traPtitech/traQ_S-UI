<script setup lang="ts">
import type { Message } from '@traptitech/traq'

import { nextTick, onUnmounted, ref, useTemplateRef } from 'vue'

import { useQall } from '/@/composables/qall/useQall'
import useMittListener from '/@/composables/utils/useMittListener'
import { messageMitt } from '/@/store/entities/messages'

import DanmakuComment from './DanmakuComment.vue'
import DanmakuStamp from './DanmakuStamp.vue'
import { useStampConfetti } from './useStampConfetti'

const { callingChannel, qallMitt } = useQall()

const comments = ref<{ id: string; flowId: number; markdown: string }[]>([])
const stamps = ref<{ id: string; stampId: string }[]>([])
const danmakuContainer = useTemplateRef<HTMLDivElement>('danmakuContainer')
const confettiLayer = useTemplateRef<HTMLDivElement>('confettiLayer')

const { showStampConfetti } = useStampConfetti(danmakuContainer, confettiLayer)

// 弾幕を閉じたあとに消す処理が残らないよう、まとめて止める
const timers = new Set<ReturnType<typeof setTimeout>>()
const later = (run: () => void, ms: number) => {
  const timer = setTimeout(() => {
    timers.delete(timer)
    run()
  }, ms)
  timers.add(timer)
}
onUnmounted(() => {
  timers.forEach(timer => clearTimeout(timer))
  timers.clear()
})

// 編集で流し直すと同じIDになるので、流したものごとに消す
let flowCount = 0
const flow = (message: Message) => {
  const flowId = ++flowCount
  comments.value.push({
    id: message.id,
    flowId,
    markdown: message.content
  })
  later(() => {
    comments.value = comments.value.filter(v => v.flowId !== flowId)
  }, 6000)
}

useMittListener(messageMitt, 'addMessage', ({ message }) => {
  if (message.channelId !== callingChannel.value) return

  flow(message)
})

useMittListener(messageMitt, 'deleteMessage', messageId => {
  comments.value = comments.value.filter(v => v.id !== messageId)
})

useMittListener(messageMitt, 'updateMessage', message => {
  if (message.channelId !== callingChannel.value) return
  comments.value = comments.value.filter(v => v.id !== message.id)
  // 一度消してから足し直して、流し直す
  void nextTick(() => {
    flow(message)
  })
})

useMittListener(qallMitt, 'pushStamp', stamp => {
  stamps.value.push({
    id: Math.random().toString(36).substring(2, 15),
    stampId: stamp
  })
  later(() => {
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
