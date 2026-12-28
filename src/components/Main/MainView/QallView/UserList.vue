<script setup lang="ts">
import { onUnmounted, useTemplateRef, watchEffect } from 'vue'

import VideoComponent from '/@/components/Main/MainView/QallView/VideoComponent.vue'
import { useQall } from '/@/composables/qall/useQall'

import ScreenShareComponent from './ScreenShareComponent.vue'
import UserCard from './UserCard.vue'
import UserSurplusCard from './UserSurplusCard.vue'

const {
  tracksMap,
  cardTracksMap,
  screenShareTrackSidMap,
  selectedSid,
  selectedTrack
} = useQall()

const largeCard = useTemplateRef<HTMLDivElement>('largeCard')
const largeCardParent = useTemplateRef<HTMLDivElement>('largeCardParent')

const resizeObserver = new ResizeObserver(entries => {
  for (const entry of entries) {
    const element = entry.target
    keepAspectRatio(element)
  }
})

const keepAspectRatio = (element: Element) => {
  if (!(element instanceof HTMLDivElement)) return
  if (!largeCard.value) return
  const { height, width } = element.getBoundingClientRect()
  const originalRatio = height / width
  const targetRatio = 9 / 16

  let newWidth
  let newHeight

  if (originalRatio > targetRatio) {
    newWidth = width
    newHeight = (newWidth * 9) / 16
  } else {
    newHeight = height
    newWidth = (newHeight * 16) / 9
  }
  largeCard.value.style.width = `${newWidth}px`
  largeCard.value.style.height = `${newHeight}px`
}

watchEffect(() => {
  if (!largeCardParent.value) return
  resizeObserver.unobserve(largeCardParent.value)
  resizeObserver.observe(largeCardParent.value)
  keepAspectRatio(largeCardParent.value)
})

onUnmounted(() => {
  resizeObserver.disconnect()
})
</script>

<template>
  <div
    v-if="selectedTrack !== undefined"
    :key="selectedTrack.trackPublication?.trackSid"
    :class="$style.parentContainer"
  >
    <div :class="$style.flexContainer">
      <div ref="largeCardParent" :class="$style.largeCardParent">
        <div
          ref="largeCard"
          :class="$style.largeCard"
          @click="selectedSid = undefined"
        >
          <VideoComponent
            v-if="
              selectedTrack.trackPublication?.kind === 'video' &&
              !screenShareTrackSidMap.has(selectedSid ?? '')
            "
            :track-info="selectedTrack"
          />
          <ScreenShareComponent
            v-else-if="selectedTrack.trackPublication?.kind === 'video'"
            :track-info="selectedTrack"
            :audio-track-info="
              tracksMap.get(screenShareTrackSidMap.get(selectedSid ?? '') ?? '')
            "
            not-mute
          />
          <UserCard
            v-else-if="selectedTrack.trackPublication?.kind === 'audio'"
            :track-info="selectedTrack"
          />
        </div>
      </div>

      <div :class="$style.subViewContainer">
        <template
          v-for="([sid, track], index) in cardTracksMap.entries()"
          :key="sid"
        >
          <div v-if="index < 5" :class="$style.card" @click="selectedSid = sid">
            <VideoComponent
              v-if="
                track.trackPublication?.kind === 'video' &&
                !screenShareTrackSidMap.has(sid)
              "
              :track-info="track"
            />
            <ScreenShareComponent
              v-else-if="track.trackPublication?.kind === 'video'"
              :track-info="track"
              :audio-track-info="
                tracksMap.get(screenShareTrackSidMap.get(sid) ?? '')
              "
            />
            <UserCard
              v-else-if="track.trackPublication?.kind === 'audio'"
              :track-info="track"
            />
          </div>
        </template>
        <div v-if="cardTracksMap.size > 5" :class="$style.card">
          <UserSurplusCard
            :number="cardTracksMap.size - 5"
            @switch="
              () => {
                selectedSid = undefined
              }
            "
          />
        </div>
      </div>
    </div>
  </div>

  <div v-else :class="$style.gridContainer">
    <template v-for="[sid, track] in cardTracksMap.entries()" :key="sid">
      <div
        v-if="
          track.trackPublication?.kind === 'video' &&
          !screenShareTrackSidMap.has(sid)
        "
        :class="$style.smallCard"
        @click="selectedSid = sid"
      >
        <VideoComponent :track-info="track" />
      </div>
      <div
        v-else-if="track.trackPublication?.kind === 'video'"
        :class="$style.smallCard"
        @click="selectedSid = sid"
      >
        <ScreenShareComponent
          :track-info="track"
          :audio-track-info="
            tracksMap.get(screenShareTrackSidMap.get(sid) ?? '')
          "
        />
      </div>
      <div
        v-else-if="track.trackPublication?.kind === 'audio'"
        :class="$style.smallCard"
        @click="selectedSid = sid"
      >
        <UserCard :track-info="track" />
      </div>
    </template>
  </div>
</template>
<style lang="scss" module>
.parentContainer {
  container-type: size;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: 4px;
  height: 100%;
  width: 100%;
}

.flexContainer {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  height: 100%;
  width: 100%;
}

.largeCardParent {
  flex-grow: 1;
  min-height: 0;
  max-width: 100%;
  max-height: 100%;
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
}

.largeCard {
  width: 100%;
  height: 100%;
  margin: 0 auto;
  cursor: pointer;
}

.subViewContainer {
  flex-shrink: 0;
  height: 108px;
  display: flex;
  // 並びきらないときは、端のカードまでスクロールできるようにする
  justify-content: safe center;
  overflow-x: auto;
  align-items: center;
  gap: 4px;
  width: 100%;
}

// 低い画面では、拡大したカードを優先する
@container (height < 240px) {
  .subViewContainer {
    display: none;
  }
}

.gridContainer {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  grid-auto-rows: 108px;
  gap: 8px;
  overflow-y: auto;
  min-height: 0;
  width: 100%;
  // 192pxのカードを5枚まで
  max-width: 992px;
  margin: 0 auto;
}

.smallCard {
  height: 108px;
  max-width: 192px;
  cursor: pointer;
}

.card {
  flex-shrink: 0;
  cursor: pointer;
  height: 108px;
  width: 192px;
}
</style>
