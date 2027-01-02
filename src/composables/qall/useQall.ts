import { type Ref, computed, watch } from 'vue'

import { Track } from 'livekit-client'

import type {
  CallParticipant,
  CallSession
} from '/@/composables/qall/callSession'
import {
  type TrackInfo,
  useLiveKitSDK
} from '/@/composables/qall/useLiveKitSDK'
import { waitAtMost } from '/@/lib/basic/timer'
import {
  type DevicePosition,
  arrangeDevices,
  isSoundboardIdentity,
  labelDevice
} from '/@/lib/qall/identity'
import { wsListener } from '/@/lib/websocket'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useTts } from '/@/store/app/tts'
import { useUserVolume } from '/@/store/app/userVolume'
import { useMeStore } from '/@/store/domain/me'
import { useRoomsStore } from '/@/store/domain/rooms'
import { messageMitt } from '/@/store/entities/messages'
import { useUsersStore } from '/@/store/entities/users'
import { useToastStore } from '/@/store/ui/toast'

const {
  session,
  joinRoom,
  leaveRoom,
  addScreenShareTrack,
  stopCamera,
  stopScreenShare,
  isCameraOn,
  isScreenSharing,
  isMicStarting,
  isCameraStarting,
  isScreenShareStarting,
  participants,
  addCameraTrack,
  publishData,
  toggleMicTrack,
  tracksMap,
  screenShareTrackSidMap,
  speakerIdentities,
  isMicOn,
  qallMitt
} = useLiveKitSDK()
const { myId } = useMeStore()
const { addErrorToast, addInfoToast, addToast } = useToastStore()
const { usersMap } = useUsersStore()
const { addQueue, stop: stopReading } = useTts()

const rtcSettings = useRtcSettings()

messageMitt.on('addMessage', ({ message }) => {
  if (!rtcSettings.isTtsEnabled.value) return
  if (callingChannel.value !== message.channelId) return
  if (myId.value === message.userId) return

  const userDisplayName =
    usersMap.value.get(message.userId)?.displayName ?? 'はてな'
  addQueue({
    channelId: message.channelId,
    userDisplayName,
    text: message.content
  })
})

// ログアウトした後は、画面から通話を抜けられない
wsListener.on('reset', () => leaveRoom())

/** 今の通話が持つ状態を読み書きする。通話がなければ初期値になり、書いても残らない */
const callState = <T>(pick: (target: CallSession) => Ref<T>, initial: T) =>
  computed({
    get: () => (session.value ? pick(session.value).value : initial),
    set: value => {
      if (session.value) pick(session.value).value = value
    }
  })

const callingChannel = computed(() =>
  session.value?.joined.value ? session.value.channelId : ''
)
const isSubView = callState(target => target.isSubView, false)
/** 大きく表示しているトラック。映像や音声はtracksMapから引き、なくなったら一覧に戻る */
const selectedSid = callState(target => target.selectedSid, undefined)
const selectedTrack = computed(() =>
  tracksMap.value.get(selectedSid.value ?? '')
)
const backgroundFile = callState(target => target.backgroundFile, undefined)

let isJoining = false
const getQallingState = (channelId: string) => {
  if (!callingChannel.value) return 'none'
  if (callingChannel.value === channelId && !isSubView.value) return 'mainView'
  return 'subView'
}

const sharedAudioSids = computed(
  () => new Set(screenShareTrackSidMap.value.values())
)
/** 画面共有の音声か。古いクライアントの共有は、対応が届くまでほかの音声と区別できない */
const isScreenShareAudio = (sid: string, track: TrackInfo) =>
  track.trackPublication?.kind === Track.Kind.Audio &&
  (track.trackPublication.source === Track.Source.ScreenShareAudio ||
    sharedAudioSids.value.has(sid))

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

/** 参加者の一覧に並べる端末 */
export type ParticipantDevice = CallParticipant & {
  userId: string
  position: DevicePosition
  /** マイクを使っていない端末ではundefined */
  microphone?: TrackInfo
}
const participantDevices = computed((): ParticipantDevice[] => {
  const microphones = new Map(
    [...cardTracksMap.value.values()]
      .filter(track => track.trackPublication?.kind === Track.Kind.Audio)
      .map(track => [track.identity, track])
  )
  return arrangeDevices(participants.value).map(device => ({
    ...device,
    microphone: microphones.get(device.identity)
  }))
})

/** 端末ごとのカードに、参加者の一覧と同じ名前を付ける。1台だけで参加している人には付けない */
const cardDeviceLabels = computed(
  () =>
    new Map(
      participantDevices.value
        .filter(device => device.position.count > 1)
        .map(device => [device.identity, labelDevice(device)])
    )
)

// 次の通話の読み上げを止めないよう、通話が終わったらすぐに止める
watch(
  callingChannel,
  channelId => {
    if (!channelId) stopReading()
  },
  { flush: 'sync' }
)

qallMitt.on('disconnected', () => {
  addErrorToast('通話から切断されました')
})

/** 前の版のtraQをほかのタブで開いていると、閉じるまで設定を読めない */
const SETTINGS_WAIT_MS = 3000

/** 読む前に参加すると、選んだ機器や音量を使わずに音が出る。参加してよいか */
const waitForSettings = async () => {
  const results = await waitAtMost(
    // 片方を読めなくても、もう片方は待つ
    Promise.allSettled([
      rtcSettings.restoringPromise,
      useUserVolume().restoringPromise
    ]),
    SETTINGS_WAIT_MS
  )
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

  const joinQall = async (channelName: string, isWebinar: boolean = false) => {
    if (callingChannel.value) {
      await leaveRoom()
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
      await joinRoom(channelName, isWebinar)
    } catch (e) {
      // eslint-disable-next-line no-console
      console.error('[Qall] failed to join', e)
      addErrorToast('Qallへの参加に失敗しました')
    } finally {
      isJoining = false
    }
  }

  return {
    callingChannel,
    isSubView,
    rooms,
    getParticipantUserIds,
    joinQall,
    leaveQall: () => leaveRoom(),
    addScreenShareTrack,
    addCameraTrack,
    backgroundFile,
    stopCamera,
    stopScreenShare,
    publishData,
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
    participantDevices,
    cardDeviceLabels,
    speakerIdentities,
    selectedSid,
    selectedTrack
  }
}
