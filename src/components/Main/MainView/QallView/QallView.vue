<script setup lang="ts">
import type { User } from '@traptitech/traq'

import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  useTemplateRef,
  watch
} from 'vue'

import { useEventListener } from '@vueuse/core'
import { Track } from 'livekit-client'

import ClickOutside from '/@/components/UI/ClickOutside'
import IconButton from '/@/components/UI/IconButton.vue'
import { useCameraSettings } from '/@/composables/qall/useCameraSettings'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'
import { useQall } from '/@/composables/qall/useQall'
import {
  deviceLabelOf,
  groupByDevice,
  isSoundboardIdentity
} from '/@/lib/qall/identity'
import { useUsersStore } from '/@/store/entities/users'
import { useStampPickerInvoker } from '/@/store/ui/stampPicker'
import { useToastStore } from '/@/store/ui/toast'

import CallControlButton from './CallControlButton.vue'
import CallControlButtonSmall from './CallControlButtonSmall.vue'
import CameraDetailSetting from './CameraDetailSetting.vue'
import DanmakuContainer from './DanmakuContainer.vue'
import DetailButton from './DetailButton.vue'
import ParticipantList from './ParticipantList.vue'
import QallMessageView from './QallMessageView.vue'
import ScreenShareDetailSetting from './ScreenShareDetailSetting.vue'
import SoundBoard from './SoundBoard.vue'
import UserList from './UserList.vue'

const {
  tracksMap,
  screenShareTracks,
  callingChannel,
  leaveQall,
  addScreenShareTrack,
  stopCamera,
  stopScreenShare,
  publishData,
  toggleMicMute,
  qallMitt,
  rooms,
  canPublish,
  isWebinar,
  changeSpeakingPermission,
  pendingSpeakingPermissionUserIds,
  isMicOn,
  isCameraOn,
  isScreenSharing,
  isMicStarting,
  isCameraStarting,
  isScreenShareStarting,
  participantIdentities,
  localIdentity,
  isSubView
} = useQall()

const { usersMap } = useUsersStore()
const { addErrorToast } = useToastStore()

const { updateVideoInputs, startCamera } = useCameraSettings()
onMounted(updateVideoInputs)
useEventListener(navigator.mediaDevices, 'devicechange', updateVideoInputs)

// 開始中もボタンで取り消せるので、オンとして見せる
const isMicActive = computed(() => isMicOn.value || isMicStarting.value)
const isCameraActive = computed(
  () => isCameraOn.value || isCameraStarting.value
)
const isScreenShareActive = computed(
  () => isScreenSharing.value || isScreenShareStarting.value
)
const micIcon = computed(() =>
  isMicActive.value ? 'microphone' : 'microphone-off'
)
const cameraIcon = computed(() =>
  isCameraActive.value ? 'video' : 'video-off'
)
const screenShareIcon = computed(() =>
  isScreenShareActive.value ? 'stop-screen-share' : 'screen-share'
)

const toggleAudio = () => toggleMicMute()

const toggleVideo = async () => {
  if (isCameraActive.value) {
    await stopCamera()
  } else {
    await startCamera()
  }
}

const toggleScreen = async () => {
  if (isScreenShareActive.value) {
    await stopScreenShare()
  } else {
    await addScreenShareTrack()
  }
}

const handleSound = () => {
  showSoundBoard.value = !showSoundBoard.value
}

const reactionButton = useTemplateRef<HTMLDivElement>('reactionButton')
const {
  isThisOpen: isReactionPickerOpen,
  openStampPicker,
  closeStampPicker
} = useStampPickerInvoker(
  async stampData => {
    try {
      await publishData({ type: 'stamp', message: stampData.id })
      qallMitt.emit('pushStamp', stampData.id)
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[Qall] failed to send a reaction', e)
      addErrorToast('リアクションの送信に失敗しました')
    }
  },
  reactionButton,
  false,
  'bottom-left'
)
onBeforeUnmount(() => {
  if (isReactionPickerOpen.value) closeStampPicker()
})
const handleReaction = () => {
  openStampPicker()
}

const showParticipants = ref(false)

const handleGroup = () => {
  showParticipants.value = !showParticipants.value
}

const showSoundBoard = ref(false)

const filteredParticipants = computed(() => {
  const screenShareAudioSids = new Set(
    screenShareTracks.value.map(([, audioSid]) => audioSid)
  )
  const micTracks = new Map<string, TrackInfo>()
  for (const [sid, trackInfo] of tracksMap.value.entries()) {
    if (trackInfo.trackPublication?.kind !== 'audio') continue
    if (trackInfo.trackPublication.source === Track.Source.ScreenShareAudio) {
      continue
    }
    if (screenShareAudioSids.has(sid)) continue
    if (isSoundboardIdentity(trackInfo.identity)) continue
    micTracks.set(trackInfo.identity, trackInfo)
  }

  const room = rooms.value.find(r => r.channel.id === callingChannel.value)
  const entries: {
    user: User
    identity: string
    trackInfo: TrackInfo | undefined
    canPublish: boolean
  }[] = []
  for (const participant of room?.participants ?? []) {
    entries.push({
      user: participant.user,
      identity: participant.identity,
      trackInfo: micTracks.get(participant.identity),
      canPublish: participant.canPublish
    })
  }
  const knownIdentities = new Set(entries.map(e => e.identity))
  for (const [identity, trackInfo] of micTracks) {
    if (knownIdentities.has(identity)) continue
    const user = usersMap.value.get(trackInfo.userId)
    if (!user) continue
    entries.push({ user, identity, trackInfo, canPublish: true })
  }

  const identities = [
    ...participantIdentities.value,
    ...entries.map(entry => entry.identity)
  ]
  return groupByDevice(entries, entry => entry.identity).map(entry => ({
    ...entry,
    deviceLabel: deviceLabelOf(entry.identity, identities)
  }))
})

const showCameraDetailSetting = ref(false)
const showShareScreenSettingDetail = ref(false)
// 発言権限がなくなったら、発言用のパネルは閉じる。付け直したときに開いたまま出てこないように
watch(canPublish, can => {
  if (can) return
  showSoundBoard.value = false
  showCameraDetailSetting.value = false
  showShareScreenSettingDetail.value = false
})

const showDanmaku = ref(true)
const toggleDanmaku = () => {
  showDanmaku.value = !showDanmaku.value
}
</script>

<template>
  <div :class="$style.Block">
    <QallMessageView :channel-id="callingChannel" :typing-users="[]">
      <DanmakuContainer v-if="showDanmaku" />
      <div :class="$style.iconContainer">
        <span v-if="isWebinar" :class="$style.webinarBadge">ウェビナー</span>
        <IconButton
          :icon-name="`comment${showDanmaku ? '' : '-off'}-outline`"
          icon-mdi
          :class="$style.headerButton"
          @click="toggleDanmaku"
        />
        <IconButton
          icon-name="close"
          icon-mdi
          :class="$style.headerButton"
          @click="isSubView = true"
        />
      </div>
      <div :class="$style.stackContainer">
        <UserList :class="$style.userList" />
        <div :class="$style.controlBarContainer">
          <div :class="$style.controlBar">
            <div :class="$style.smallButtonGroup">
              <ClickOutside
                v-if="canPublish"
                @click-outside="showSoundBoard = false"
              >
                <div>
                  <CallControlButtonSmall
                    icon="sound_detection_loud_sound"
                    :on-click="handleSound"
                  />
                  <SoundBoard v-if="showSoundBoard" />
                </div>
              </ClickOutside>
              <div ref="reactionButton">
                <CallControlButtonSmall
                  icon="add_reaction"
                  :on-click="handleReaction"
                />
              </div>
            </div>
            <div :class="$style.verticalBar" />
            <p v-if="isWebinar && !canPublish" :class="$style.listenerNote">
              ウェビナーのため視聴のみです（発言権限を持つ人が付与できます）
            </p>
            <div v-if="canPublish" :class="$style.buttonWithDetail">
              <CallControlButton
                :icon="screenShareIcon"
                :is-on="isScreenShareActive"
                :is-starting="isScreenShareStarting"
                :on-click="toggleScreen"
                :mdi="false"
                :inverted="isScreenShareActive"
              />
              <DetailButton @click="showShareScreenSettingDetail = true" />
            </div>
            <ScreenShareDetailSetting
              :open="showShareScreenSettingDetail"
              @close="showShareScreenSettingDetail = false"
            />
            <div v-if="canPublish" :class="$style.buttonWithDetail">
              <CallControlButton
                :icon="cameraIcon"
                :is-on="isCameraActive"
                :is-starting="isCameraStarting"
                :on-click="toggleVideo"
                :inverted="isCameraActive"
              />
              <DetailButton @click="showCameraDetailSetting = true" />
            </div>
            <CameraDetailSetting
              :open="showCameraDetailSetting"
              @close="showCameraDetailSetting = false"
            />
            <CallControlButton
              v-if="canPublish"
              :icon="micIcon"
              :is-on="isMicActive"
              :is-starting="isMicStarting"
              :on-click="toggleAudio"
              :inverted="isMicActive"
            />
            <CallControlButton
              icon="phone-hangup"
              is-on
              :on-click="leaveQall"
              :on-background-color="'#F26451'"
            />
            <div :class="$style.verticalBar" />
            <div :class="$style.smallButtonGroup">
              <ClickOutside @click-outside="showParticipants = false">
                <div>
                  <div v-if="showParticipants" :class="$style.participantsList">
                    <div :class="$style.participantsContent">
                      <ParticipantList
                        v-for="participant in filteredParticipants"
                        :key="participant.identity"
                        :participant="participant.user"
                        :track-info="participant.trackInfo"
                        :is-local="participant.identity === localIdentity"
                        :device-label="participant.deviceLabel"
                        :webinar="
                          isWebinar
                            ? {
                                canPublish: participant.canPublish,
                                canManage: canPublish,
                                pending: pendingSpeakingPermissionUserIds.has(
                                  participant.user.id
                                )
                              }
                            : undefined
                        "
                        @change-speaking-permission="
                          value =>
                            changeSpeakingPermission(participant.user.id, value)
                        "
                      />
                    </div>
                  </div>
                  <CallControlButtonSmall
                    icon="account-multiple"
                    :on-click="handleGroup"
                    mdi
                  />
                </div>
              </ClickOutside>
            </div>
          </div>
        </div>
      </div>
    </QallMessageView>
  </div>
</template>

<style lang="scss" module>
.Block {
  height: 100%;
  width: 100%;
  position: relative;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.listenerNote {
  @include color-ui-secondary;
  @include size-body2;
  max-width: 20rem;
}

.webinarBadge {
  padding: 2px 8px;
  border-radius: 4px;
  @include background-secondary;
  @include color-ui-primary;
  @include size-caption;
}

.stackContainer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  height: 100%;
}

.userList {
  flex-grow: 1;
}

.controlBarContainer {
  width: 100%;
  display: flex;
  justify-content: end;
  flex-grow: 0;
  margin-bottom: 24px;
}

.controlBar {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  align-items: center;
  gap: 16px;
  width: 100%;
}

.smallButtonGroup {
  display: flex;
  align-items: center;
  gap: 8px;
}

.buttonWithDetail {
  position: relative;
  flex-shrink: 0;
}

.participantsList {
  position: absolute;
  bottom: 100%;
  // 幅が足りればボタンの上に、足りなければ画面の端に寄せる
  right: max(0px, 50% - 300px);
  width: min(450px, 100%);
  height: 300px;
  @include background-primary;
  border-radius: 8px;
  margin-bottom: 8px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.1);
  @include color-ui-primary;
}

.participantsContent {
  height: 100%;
  overflow-y: auto;
  padding: 16px;
  border: 2px solid $theme-background-secondary-default;
  border-radius: 8px;
}

.verticalBar {
  width: 1px;
  height: 64px;
  background-color: $theme-ui-tertiary-default;
  margin: 0 16px;
}

.headerButton {
  @include color-ui-primary;
}

.iconContainer {
  // カードより手前に出す
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 4px;
  position: absolute;
  top: 1rem;
  right: 1rem;
}
</style>
