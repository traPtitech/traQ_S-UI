import { computed, ref } from 'vue'

import { isAxiosError } from 'axios'
import { type LocalAudioTrack, Track } from 'livekit-client'

import {
  type TrackInfo,
  useLiveKitSDK
} from '/@/composables/qall/useLiveKitSDK'
import { clearParticipantVolumes } from '/@/composables/qall/useQallVolume'
import apis from '/@/lib/apis'
import { isSoundboardIdentity } from '/@/lib/qall/identity'
import { speakingPermissionErrors } from '/@/lib/qall/webinar'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useTts } from '/@/store/app/tts'
import { useUserVolume } from '/@/store/app/userVolume'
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
  localIdentity,
  addCameraTrack,
  setLocalTrackMute,
  publishData,
  toggleMicTrack,
  tracksMap,
  screenShareTrackSidMap,
  speakerIdentities,
  isMicOn,
  canPublish,
  isWebinar,
  qallMitt
} = useLiveKitSDK()
const { myId } = useMeStore()
const { addErrorToast, addInfoToast, addToast } = useToastStore()
const { usersMap } = useUsersStore()
const { addQueue, stop: stopReading } = useTts()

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

const pendingSpeakingPermissionUserIds = ref(new Set<string>())

const changeSpeakingPermission = async (
  userId: string,
  newCanPublish: boolean
) => {
  if (!callingChannel.value) return
  // 待つ間に通話が替わっても、次の通話の記録を消さないよう、この通話の集合を持つ
  const pending = pendingSpeakingPermissionUserIds.value
  if (pending.has(userId)) return
  pending.add(userId)
  try {
    const res = await apis.changeParticipantRole(callingChannel.value, [
      { users: [{ userId, canPublish: newCanPublish }] }
    ])
    const errors = speakingPermissionErrors(res.data)
    if (errors.length > 0) {
      // eslint-disable-next-line no-console
      console.error('[Qall] failed to change the speaking permission', errors)
      addErrorToast('発言権限の変更に失敗しました')
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[Qall] failed to change the speaking permission', e)
    const message: unknown = isAxiosError(e)
      ? e.response?.data?.message
      : undefined
    if (typeof message === 'string' && message.includes('at least one')) {
      addErrorToast('発言権限を持つ人が1人もいなくなるため、外せません')
    } else {
      addErrorToast('発言権限の変更に失敗しました')
    }
  } finally {
    pending.delete(userId)
  }
}

// 退出音を待つ間に次の通話へ参加しても消さないよう、表示の状態は待つ前に戻す
const resetCallView = () => {
  callingChannel.value = ''
  isSubView.value = false
  selectedSid.value = undefined
  pendingSpeakingPermissionUserIds.value = new Set()
  clearParticipantVolumes()
  stopReading()
}

qallMitt.on('disconnected', () => {
  resetCallView()
  addErrorToast('通話から切断されました')
})

/** 前の版のtraQをほかのタブで開いていると、閉じるまで設定を読めない */
const SETTINGS_WAIT_MS = 3000

/** 読む前に参加すると、選んだ機器や音量を使わずに音が出る。参加してよいか */
const waitForSettings = async () => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const results = await Promise.race([
    // 片方を読めなくても、もう片方は待つ
    Promise.allSettled([
      rtcSettings.restoringPromise,
      useUserVolume().restoringPromise
    ]),
    new Promise<undefined>(resolve => {
      timer = setTimeout(() => resolve(undefined), SETTINGS_WAIT_MS)
    })
  ])
  clearTimeout(timer)
  if (!results) {
    addToast({
      type: 'error',
      text: 'Qallの設定を読み込めないため、参加できませんでした。traQを開いているほかのタブを閉じて、もう一度お試しください',
      timeout: 10000
    })
    return false
  }
  // 壊れて読めない設定を待っても読めないので、初期設定で参加する
  const failures = results.filter(r => r.status === 'rejected')
  if (failures.length > 0) {
    // eslint-disable-next-line no-console
    console.error(
      '[Qall] failed to restore the settings',
      ...failures.map(f => f.reason)
    )
    addInfoToast('Qallの設定を読み込めなかったため、初期設定で参加します')
  }
  return true
}

export const useQall = () => {
  const { rooms } = useRoomsStore()

  /** チャンネルの通話にいる人。複数の端末で参加していても1人として数える */
  const getParticipantUserIds = (channelId: string) => {
    const room = rooms.value.find(room => room.channel.id === channelId)
    return [...new Set(room?.participants.map(p => p.user.id))]
  }

  const joinQall = async (channelName: string, asWebinar: boolean = false) => {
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
      if (!(await waitForSettings())) return
      if (await joinRoom(channelName, asWebinar)) {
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
    canPublish,
    isWebinar,
    changeSpeakingPermission,
    pendingSpeakingPermissionUserIds,
    isCameraOn,
    isScreenSharing,
    isMicStarting,
    isCameraStarting,
    isScreenShareStarting,
    participantIdentities,
    localIdentity,
    speakerIdentities,
    selectedSid,
    selectedTrack
  }
}
