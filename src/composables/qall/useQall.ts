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
import apis from '/@/lib/apis'
import { waitAtMost } from '/@/lib/basic/timer'
import {
  type DevicePosition,
  arrangeDevices,
  isSoundboardIdentity,
  labelDevice,
  userIdFromIdentity
} from '/@/lib/qall/identity'
import { LONG_NOTICE_MS } from '/@/lib/qall/notice'
import { hasNoResponse, isNoSpeakerLeftError } from '/@/lib/qall/webinar'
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
  canPublish,
  isWebinar,
  qallMitt
} = useLiveKitSDK()
const { myId } = useMeStore()
const { addErrorToast, addInfoToast, addToast, deleteToast } = useToastStore()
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

const pendingSpeakingPermissionUserIds = computed(
  (): ReadonlySet<string> =>
    session.value?.pendingPermissionUserIds ?? new Set()
)

/** 返ってこないと、その人の発言権限を変えられないままになる */
const PERMISSION_REQUEST_TIMEOUT_MS = 10000

/** 権限を持っていても通話にいない人は、ほかの人に付与できない */
const confirmRevoking = (userId: string) => {
  const hasOtherSpeaker = participants.value.some(
    p => p.canPublish && userIdFromIdentity(p.identity) !== userId
  )
  return (
    hasOtherSpeaker ||
    confirm(
      '通話に、ほかに発言できる人がいません。外すと、発言権限を持つ人が参加するまで、誰も話したり権限を付与したりできなくなります。本当に外しますか？'
    )
  )
}

const changeSpeakingPermission = async (
  userId: string,
  newCanPublish: boolean
) => {
  const target = session.value
  if (!target?.joined.value) return
  const pending = target.pendingPermissionUserIds
  if (pending.has(userId)) return
  if (!newCanPublish && !confirmRevoking(userId)) return
  const reportFailure = (detail: unknown, message: string) => {
    // eslint-disable-next-line no-console
    console.error('[Qall] failed to change the speaking permission', detail)
    // 抜けた通話の失敗は、次の通話では知らせない
    if (session.value !== target) return
    const id = addToast({
      type: 'error',
      text: message,
      timeout: LONG_NOTICE_MS
    })
    target.hold(() => deleteToast(id))
  }
  pending.add(userId)
  try {
    const { data } = await apis.changeParticipantRole(
      target.channelId,
      [{ users: [{ userId, canPublish: newCanPublish }] }],
      { timeout: PERMISSION_REQUEST_TIMEOUT_MS }
    )
    const failures = data.results?.filter(r => r.status !== 'success') ?? []
    if (failures.length > 0) {
      // 変更は保存されていて、サーバーが後から反映し直す
      reportFailure(
        failures,
        '発言権限の変更を、まだ反映できていない端末があります'
      )
    }
  } catch (e) {
    reportFailure(
      e,
      isNoSpeakerLeftError(e)
        ? '発言権限を持つ人が1人もいなくなるため、外せません'
        : hasNoResponse(e)
          ? '発言権限を変更できたか確認できませんでした。参加者の一覧を確認してください'
          : '発言権限の変更に失敗しました'
    )
  } finally {
    pending.delete(userId)
  }
}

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
      timeout: LONG_NOTICE_MS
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
      await joinRoom(channelName, asWebinar)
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
    canPublish,
    isWebinar,
    changeSpeakingPermission,
    pendingSpeakingPermissionUserIds,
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
