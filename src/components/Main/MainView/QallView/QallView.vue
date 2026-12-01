<script setup lang="ts">
import type { User } from '@traptitech/traq'

import { computed, onMounted, ref, useTemplateRef } from 'vue'

import ClickOutside from '/@/components/UI/ClickOutside'
import IconButton from '/@/components/UI/IconButton.vue'
import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'
import { useQall } from '/@/composables/qall/useQall'
import { isSoundboardIdentity } from '/@/lib/qall/identity'
import { useUsersStore } from '/@/store/entities/users'
import { useStampPickerInvoker } from '/@/store/ui/stampPicker'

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
  addCameraTrack,
  removeVideoTrack,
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
  isSubView
} = useQall()

const { usersMap } = useUsersStore()

const micIcon = computed(() =>
  isMicOn.value ? 'microphone' : 'microphone-off'
)
const cameraIcon = computed(() => (isCameraOn.value ? 'video' : 'video-off'))
const screenShareIcon = computed(() =>
  isScreenSharing.value ? 'stop-screen-share' : 'screen-share'
)

const toggleAudio = async () => {
  try {
    toggleMicMute()
    isMicOn.value = !isMicOn.value
  } catch (_) {}
}

const toggleVideo = async () => {
  try {
    if (!isCameraOn.value) {
      await addCameraTrack(selectedVideoInput.value)
      isCameraOn.value = true
    } else {
      for (const trackInfo of tracksMap.value.values()) {
        if (
          !trackInfo.isRemote &&
          trackInfo.trackPublication?.kind === 'video' &&
          !trackInfo.trackPublication.source?.includes('screen')
        ) {
          await removeVideoTrack(trackInfo.trackPublication)
        }
      }
      isCameraOn.value = false
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Failed to toggle video:', err)
  }
}

const toggleScreen = async () => {
  try {
    if (!isScreenSharing.value) {
      isScreenSharing.value = await addScreenShareTrack()
    } else {
      for (const trackInfo of tracksMap.value.values()) {
        if (
          !trackInfo.isRemote &&
          trackInfo.trackPublication?.kind === 'video' &&
          trackInfo.trackPublication.source?.includes('screen')
        ) {
          await removeVideoTrack(trackInfo.trackPublication)
        }
      }
      isScreenSharing.value = false
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('Failed to toggle screen sharing:', err)
  }
}

const handleSound = () => {
  showSoundBoard.value = true
}

const reactionButton = useTemplateRef<HTMLDivElement>('reactionButton')
const { openStampPicker } = useStampPickerInvoker(
  async stampData => {
    try {
      await publishData({ type: 'stamp', message: stampData.id })
      qallMitt.emit('pushStamp', stampData.id)
      openStampPicker()
    } catch (_) {}
  },
  reactionButton,
  false,
  'bottom-left'
)
const handleReaction = () => {
  openStampPicker()
}

const showParticipants = ref(false)

const handleGroup = () => {
  showParticipants.value = !showParticipants.value
}

const videoInputs = ref<MediaDeviceInfo[]>([])
onMounted(async () => {
  const devices = await navigator.mediaDevices.enumerateDevices()
  videoInputs.value = devices.filter(d => d.kind === 'videoinput')
})
const selectedVideoInput = ref<MediaDeviceInfo>()
const backgroundImage = ref<File>()
const backgroundType = ref<'original' | 'blur' | 'file' | 'screen'>('original')

const showSoundBoard = ref(false)

const filteredParticipants = computed(() => {
  const screenShareAudioSids = new Set(
    screenShareTracks.value.map(([, audioSid]) => audioSid)
  )
  const micTracks = new Map<string, TrackInfo>()
  for (const [sid, trackInfo] of tracksMap.value.entries()) {
    if (trackInfo.trackPublication?.kind !== 'audio') continue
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
    const user = usersMap.value.get(trackInfo.userName)
    if (!user) continue
    entries.push({ user, identity, trackInfo, canPublish: true })
  }

  const identitiesByUser = new Map<string, string[]>()
  for (const { user, identity } of entries) {
    identitiesByUser.set(user.id, [
      ...(identitiesByUser.get(user.id) ?? []),
      identity
    ])
  }
  return entries.map(entry => {
    const identities = identitiesByUser.get(entry.user.id) ?? []
    if (identities.length <= 1) {
      return { ...entry, deviceLabel: undefined }
    }
    const index = identities.toSorted().indexOf(entry.identity) + 1
    return { ...entry, deviceLabel: `端末${index}` }
  })
})

const handleBackgroundSave = (data: {
  backgroundType: 'original' | 'blur' | 'file' | 'screen'
  backgroundImage?: File
  selectedVideoInput?: MediaDeviceInfo
}) => {
  backgroundType.value = data.backgroundType
  backgroundImage.value = data.backgroundImage
  showCameraDetailSetting.value = false
}

const showCameraDetailSetting = ref(false)
const showShareScreenSettingDetail = ref(false)

const showDanmaku = ref(true)
const toggleDanmaku = () => {
  showDanmaku.value = !showDanmaku.value
}
</script>

<template>
  <div :class="$style.Block">
    <QallMessageView :channel-id="callingChannel" :typing-users="[]">
      <DanmakuContainer v-if="showDanmaku" />
      <span v-if="isWebinar" :class="$style.webinarBadge">ウェビナー</span>
      <div :class="$style.iconContainer">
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
              <div v-if="canPublish" :class="$style.soundBoardButton">
                <CallControlButtonSmall
                  icon="sound_detection_loud_sound"
                  :on-click="handleSound"
                />
                <ClickOutside @click-outside="showSoundBoard = false">
                  <SoundBoard v-if="showSoundBoard" />
                </ClickOutside>
              </div>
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
                :is-on="isScreenSharing"
                :on-click="toggleScreen"
                :mdi="false"
                :inverted="isScreenSharing"
              />
              <DetailButton @click="showShareScreenSettingDetail = true" />
              <ScreenShareDetailSetting
                :open="showShareScreenSettingDetail"
                @add="isScreenSharing = true"
                @close="showShareScreenSettingDetail = false"
              />
            </div>
            <div v-if="canPublish" :class="$style.buttonWithDetail">
              <CallControlButton
                :icon="cameraIcon"
                :is-on="isCameraOn"
                :on-click="toggleVideo"
                :inverted="isCameraOn"
              />
              <DetailButton @click="showCameraDetailSetting = true" />
              <CameraDetailSetting
                :open="showCameraDetailSetting"
                :video-inputs="videoInputs"
                @save="handleBackgroundSave"
                @add="isCameraOn = true"
                @close="showCameraDetailSetting = false"
              />
            </div>
            <CallControlButton
              v-if="canPublish"
              :icon="micIcon"
              :is-on="isMicOn"
              :on-click="toggleAudio"
              :inverted="isMicOn"
            />
            <CallControlButton
              icon="phone-hangup"
              is-on
              :on-click="leaveQall"
              :on-background-color="'#F26451'"
            />
            <div :class="$style.verticalBar" />
            <div :class="$style.smallButtonGroup">
              <div :class="$style.participantsContainer">
                <ClickOutside @click-outside="showParticipants = false">
                  <div v-if="showParticipants" :class="$style.participantsList">
                    <div :class="$style.participantsContent">
                      <ParticipantList
                        v-for="participant in filteredParticipants"
                        :key="participant.identity"
                        :participant="participant.user"
                        :track-info="participant.trackInfo"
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
                </ClickOutside>
                <CallControlButtonSmall
                  icon="account-multiple"
                  :on-click="handleGroup"
                  mdi
                />
              </div>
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
  position: absolute;
  top: 16px;
  left: 16px;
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
  display: flex;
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
  display: inline-block;
}

.soundBoardButton {
  position: relative;
}

.participantsContainer {
  position: relative;
}

.participantsList {
  position: absolute;
  bottom: 100%;
  right: 50%;
  width: 450px;
  height: 300px;
  @include background-primary;
  border-radius: 8px;
  margin-bottom: 8px;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.1);
  transform: translateX(50%);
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
  display: flex;
  gap: 4px;
  position: absolute;
  top: 1rem;
  right: 1rem;
}
</style>
