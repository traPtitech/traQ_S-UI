<script lang="ts" setup>
import { computed } from 'vue'
import { useRouter } from 'vue-router'

import { Track } from 'livekit-client'

import VideoComponent from '/@/components/Main/MainView/QallView/VideoComponent.vue'
import { useQall } from '/@/composables/qall/useQall'
import useChannelPath from '/@/composables/useChannelPath'
import { constructChannelPath } from '/@/router'

import ScreenShareComponent from './ScreenShareComponent.vue'
import UserCard from './UserCard.vue'

const {
  tracksMap,
  cardTracksMap,
  callingChannel,
  isSubView,
  selectedTrack,
  screenShareTrackSidMap
} = useQall()
const router = useRouter()
const { channelIdToPathString } = useChannelPath()

const track = computed(() =>
  selectedTrack.value
    ? [
        selectedTrack.value.trackPublication?.trackSid ?? '',
        selectedTrack.value
      ]
    : Array.from(cardTracksMap.value.entries())[0]
)

const restoreMainView = () => {
  const channelPath = channelIdToPathString(callingChannel.value) as string
  router.push(constructChannelPath(channelPath))
  isSubView.value = false
}
</script>
<template>
  <div :class="$style.container" @click="restoreMainView">
    <div
      v-if="
        track && typeof track[0] === 'string' && typeof track[1] === 'object'
      "
      :key="track[0]"
      :class="$style.subContainer"
    >
      <UserCard
        v-if="track[1].trackPublication?.kind === Track.Kind.Audio"
        :track-info="track[1]"
      />
      <ScreenShareComponent
        v-else-if="
          track[1].trackPublication?.kind === Track.Kind.Video &&
          screenShareTrackSidMap.has(track[0] ?? '')
        "
        :track-info="track[1]"
        :audio-track-info="
          tracksMap.get(screenShareTrackSidMap.get(track[0] ?? '') ?? '')
        "
      />
      <VideoComponent
        v-else-if="track[1].trackPublication?.kind === Track.Kind.Video"
        :track-info="track[1]"
      />
      <span v-else>Qallにもどる</span>
    </div>
    <div v-else>Qallにもどる</div>
  </div>
</template>

<style lang="scss" module>
.container {
  cursor: pointer;
  margin: 0.5rem;
  margin-bottom: 1rem;
}
.subContainer {
  width: 100%;
  aspect-ratio: 16 / 9;
}
</style>
