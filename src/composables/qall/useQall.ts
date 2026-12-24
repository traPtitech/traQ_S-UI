import { computed, ref } from 'vue'

import { type LocalAudioTrack, Track } from 'livekit-client'

import {
  type TrackInfo,
  useLiveKitSDK
} from '/@/composables/qall/useLiveKitSDK'
import { clearParticipantVolumes } from '/@/composables/qall/useQallVolume'
import { isSoundboardIdentity } from '/@/lib/qall/identity'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useTts } from '/@/store/app/tts'
import { useMeStore } from '/@/store/domain/me'
import { useRoomsStore } from '/@/store/domain/rooms'
import { messageMitt } from '/@/store/entities/messages'
import { useUsersStore } from '/@/store/entities/users'
import { useToastStore } from '/@/store/ui/toast'

const {
  joinRoom,
  leaveRoom,
  addScreenShareTrack,
  removeVideoTrack,
  stopCamera,
  stopScreenShare,
  isCameraOn,
  isScreenSharing,
  isMicStarting,
  isCameraStarting,
  isScreenShareStarting,
  participantIdentities,
  addCameraTrack,
  setLocalTrackMute,
  publishData,
  toggleMicTrack,
  tracksMap,
  screenShareTrackSidMap,
  speakerIdentities,
  isMicOn,
  qallMitt
} = useLiveKitSDK()
const { myId } = useMeStore()
const { addErrorToast } = useToastStore()
const { usersMap } = useUsersStore()
const { addQueue } = useTts()

const meStore = useMeStore()
const rtcSettings = useRtcSettings()

const setSpeakerMute = (track: LocalAudioTrack, muted: boolean) =>
  setLocalTrackMute(track, muted)

messageMitt.on('addMessage', ({ message }) => {
  if (!rtcSettings.isTtsEnabled.value) return
  if (callingChannel.value !== message.channelId) return
  if (meStore.myId.value === message.userId) return

  const userDisplayName =
    usersMap.value.get(message.userId)?.displayName ?? 'はてな'
  addQueue({
    channelId: message.channelId,
    userDisplayName,
    text: message.content
  })
})
const callingChannel = ref('')
let isJoining = false
const isSubView = ref(false)
const getQallingState = (channelId: string) => {
  if (!callingChannel.value) return 'none'
  if (callingChannel.value === channelId && !isSubView.value) return 'mainView'
  return 'subView'
}

/** 画面共有の音声か。古いクライアントの共有は、対応が届くまでほかの音声と区別できない */
const isScreenShareAudio = (sid: string, track: TrackInfo) =>
  track.trackPublication?.source === Track.Source.ScreenShareAudio ||
  [...screenShareTrackSidMap.value.values()].includes(sid)

/** 人のカードとして並べるトラック。効果音と、共有の映像と一緒に出す共有の音声は並べない */
const cardTracksMap = computed(
  () =>
    new Map(
      [...tracksMap.value].filter(
        ([sid, track]) =>
          !isSoundboardIdentity(track.identity) &&
          !isScreenShareAudio(sid, track)
      )
    )
)

/** 大きく表示しているトラック。映像や音声はtracksMapから引き、なくなったら一覧に戻る */
const selectedSid = ref<string>()
const selectedTrack = computed(() =>
  tracksMap.value.get(selectedSid.value ?? '')
)

// 退出音を待つ間に次の通話へ参加しても消さないよう、表示の状態は待つ前に戻す
const resetCallView = () => {
  callingChannel.value = ''
  isSubView.value = false
  selectedSid.value = undefined
  clearParticipantVolumes()
}

qallMitt.on('disconnected', () => {
  resetCallView()
  addErrorToast('通話から切断されました')
})

export const useQall = () => {
  const { rooms } = useRoomsStore()

  /** チャンネルの通話にいる人。複数の端末で参加していても1人として数える */
  const getParticipantUserIds = (channelId: string) => {
    const room = rooms.value.find(room => room.channel.id === channelId)
    return [...new Set(room?.participants.map(p => p.user.id))]
  }

  const joinQall = async (channelName: string, isWebinar: boolean = false) => {
    if (callingChannel.value) {
      await leaveQall()
      return
    }
    // 二重実行を防ぐチェック
    if (isJoining) return
    if (!myId.value) {
      addErrorToast('接続に失敗しました')
      return
    }

    isJoining = true
    try {
      if (await joinRoom(channelName, isWebinar)) {
        callingChannel.value = channelName
      }
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[Qall] failed to join', e)
      addErrorToast('Qallへの参加に失敗しました')
    } finally {
      isJoining = false
    }
  }
  const leaveQall = async () => {
    resetCallView()
    await leaveRoom()
  }

  return {
    callingChannel,
    isSubView,
    rooms,
    getParticipantUserIds,
    joinQall,
    leaveQall,
    addScreenShareTrack,
    addCameraTrack,
    removeVideoTrack,
    stopCamera,
    stopScreenShare,
    publishData,
    setSpeakerMute,
    toggleMicMute: toggleMicTrack,
    tracksMap,
    cardTracksMap,
    isScreenShareAudio,
    screenShareTrackSidMap,
    qallMitt,
    getQallingState,
    isMicOn,
    isCameraOn,
    isScreenSharing,
    isMicStarting,
    isCameraStarting,
    isScreenShareStarting,
    participantIdentities,
    speakerIdentities,
    selectedSid,
    selectedTrack
  }
}
