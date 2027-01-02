import { computed, shallowReadonly, shallowRef, watch } from 'vue'

import type {
  LocalParticipant,
  LocalTrackPublication,
  Participant,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication
} from 'livekit-client'
import { ConnectionState, Room, RoomEvent, Track } from 'livekit-client'
import mitt from 'mitt'

import apis from '/@/lib/apis'
import { resumeOnGesture } from '/@/lib/qall/audio'
import { AudioOutput, type SpeakerProblem } from '/@/lib/qall/audioOutput'
import type { BackgroundType } from '/@/lib/qall/cameraBackground'
import { isSoundboardIdentity, userIdFromIdentity } from '/@/lib/qall/identity'
import { configureLiveKitLogger } from '/@/lib/qall/livekitLogger'
import { LONG_NOTICE_MS } from '/@/lib/qall/notice'
import { ReceivedAudio } from '/@/lib/qall/receivedAudio'
import { parseIsWebinar } from '/@/lib/qall/webinar'
import AudioStreamMixer from '/@/lib/webrtc/AudioStreamMixer'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useToastStore } from '/@/store/ui/toast'

import { CallSession, type TrackInfo, type VideoKind } from './callSession'
import { startCamera } from './camera'
import {
  isEnded,
  isScreenShareSource,
  releaseVideo,
  republishVideo,
  stopVideos,
  withdrawTrack
} from './localTracks'
import {
  readMicrophoneSettings,
  recoverMicrophone,
  releaseMicrophone,
  startMicrophone,
  toggleMicrophone
} from './microphone'
import {
  endScreenShare,
  sendScreenShareAttribute,
  startScreenShare
} from './screenShare'
import { getScreenSharePairs } from './screenShareAttributes'

type QallEventMap = {
  pushStamp: string
  /** 退出の操作をせずに通話から切断された */
  disconnected: undefined
}
const { addErrorToast, addInfoToast, addToast, deleteToast } = useToastStore()
const qallMitt = mitt<QallEventMap>()
const rtcSettings = useRtcSettings()

configureLiveKitLogger()

export type { TrackInfo }

const session = shallowRef<CallSession>()
const tracksMap = computed(
  (): ReadonlyMap<string, TrackInfo> => session.value?.tracks ?? new Map()
)
const participants = computed(() => session.value?.participants.value ?? [])
const canPublish = computed(() => session.value?.canPublish.value ?? false)
const isWebinar = computed(() => session.value?.isWebinar.value ?? false)
const speakerIdentities = computed(
  () => session.value?.speakerIdentities.value ?? []
)
/** 画面共有の映像のSIDから、同じ共有の音声のSIDを引く */
const screenShareTrackSidMap = computed(() => {
  const pairs = session.value?.screenSharePairs.value ?? []
  return new Map(
    pairs
      .filter(({ identity, videoSid, audioSid }) => {
        const video = tracksMap.value.get(videoSid)
        const audio = tracksMap.value.get(audioSid)
        const isValid = (track: TrackInfo | undefined, kind: Track.Kind) =>
          !track ||
          (track.identity === identity && track.trackPublication?.kind === kind)
        // 終わった共有の対応が属性に残っていても、どちらも届いていなければ除く
        return (
          (!!video || !!audio) &&
          isValid(video, Track.Kind.Video) &&
          isValid(audio, Track.Kind.Audio)
        )
      })
      .map(({ videoSid, audioSid }) => [videoSid, audioSid])
  )
})
const isMicOn = computed(() => session.value?.isMicOn ?? false)
const receivedAudio = computed(() => session.value?.receivedAudio)

/**
 * 参加者の一覧と画面共有の対応を読み直す。
 * 参加・再接続したときにすでにある属性や権限は変更として届かないので、変わった分だけでなく全員分を読む
 */
const updateParticipants = (target: CallSession) => {
  const { localParticipant, remoteParticipants } = target.room
  const connected = [localParticipant, ...remoteParticipants.values()]
  target.participants.value = connected
    .filter(p => p.identity !== '' && !isSoundboardIdentity(p.identity))
    .map(p => ({
      identity: p.identity,
      isLocal: p === localParticipant,
      canPublish: p.permissions?.canPublish ?? false
    }))
  target.screenSharePairs.value = connected.flatMap(getScreenSharePairs)
}

function handleTrackSubscribed(
  target: CallSession,
  track: RemoteTrack,
  publication: RemoteTrackPublication,
  participant: RemoteParticipant
) {
  // 再接続の間に外れたトラックも、つながってから遅れて届く
  if (publication.track !== track) return
  if (track.kind === Track.Kind.Video || track.kind === Track.Kind.Audio) {
    // attach it to a new HTMLVideoElement or HTMLAudioElement
    target.tracks.set(publication.trackSid, {
      isRemote: true,
      trackPublication: publication,
      userId: userIdFromIdentity(participant.identity),
      identity: participant.identity
    })
  }
}

function handleTrackUnsubscribed(
  target: CallSession,
  _track: RemoteTrack,
  publication: RemoteTrackPublication,
  _participant: RemoteParticipant
) {
  // remove tracks from all attached elements
  target.tracks.delete(publication.trackSid)
}

function handleLocalTrackUnpublished(
  target: CallSession,
  publication: LocalTrackPublication
) {
  // when local tracks are ended, update UI to remove them from rendering
  target.tracks.delete(publication.trackSid)
  // 再接続ではLiveKitが同じトラックを止めずに公開し直すので、止まったトラックだけ手放す
  const track = publication.track
  if (!track || !isEnded(track)) return
  // ブラウザの共有停止などで映像だけ終わったら、同じ共有の音声も止めて取り下げる
  endScreenShare(target, track, publication.trackSid)
  target.forgetTrack(track)
}

function handleRoomMetadataChanged(target: CallSession, metadata: string) {
  target.isWebinar.value = parseIsWebinar(metadata)
}

/** 続けて変わったら、前の知らせと食い違わないよう置き換え、通話が終わったら消す */
const notifyPermission = (target: CallSession, text: string) => {
  const { permissionNotice } = target
  permissionNotice?.release()
  const id = addToast(
    { type: 'info', text, timeout: LONG_NOTICE_MS },
    permissionNotice?.id
  )
  target.permissionNotice = { id, release: target.hold(() => deleteToast(id)) }
}

function handleParticipantPermissionsChanged(
  target: CallSession,
  prevPermissions: { canPublish: boolean } | undefined,
  participant: Participant
) {
  updateParticipants(target)
  if (participant !== target.room.localParticipant) return
  const newCanPublish = participant.permissions?.canPublish ?? false
  // ほかの権限だけが変わったときにも届く
  if (newCanPublish === prevPermissions?.canPublish) return
  target.canPublish.value = newCanPublish
  if (newCanPublish) {
    // 本人が知らないうちに話し始めないよう、マイクはボタンで始めてもらう
    notifyPermission(
      target,
      '発言権限が付与されました。マイクをオンにすると話せます'
    )
    return
  }
  notifyPermission(target, '発言権限がなくなりました')
  void releaseMicrophone(target)
  void releaseVideo(target)
}

function handleLocalTrackPublished(
  target: CallSession,
  publication: LocalTrackPublication,
  participant: LocalParticipant
) {
  const { track } = publication
  if (!track) return
  // 止めた後にLiveKitが公開し直してきたトラックは、映らないので取り下げる
  if (isEnded(track)) {
    void withdrawTrack(participant, track)
    return
  }
  target.tracks.set(publication.trackSid, {
    isRemote: false,
    trackPublication: publication,
    userId: userIdFromIdentity(participant.identity),
    identity: participant.identity
  })
  void sendScreenShareAttribute(target, track)
}

function handleActiveSpeakerChange(
  target: CallSession,
  speakers: Participant[]
) {
  // show UI indicators when participant is speaking
  const { localParticipant, remoteParticipants } = target.room
  // LiveKitは、再接続の前に話していた人を残し続ける
  target.speakerIdentities.value = speakers.filter(
    s => s === localParticipant || s === remoteParticipants.get(s.identity)
  )
}

// 自分で退出するときは先にsessionを外すので、ここに来るのは予期しない切断と、ページを離れたときだけ
function handleDisconnect() {
  // 参加の途中なら、参加の処理が失敗として扱う
  if (!session.value?.joined.value) return
  void replaceSession(undefined, { silent: true })
  qallMitt.emit('disconnected')
}

async function handleReconnected(target: CallSession) {
  updateParticipants(target)
  // 接続が切れて送れなかった画面共有の対応を送り直す
  for (const video of target.screenShares.keys()) {
    void sendScreenShareAttribute(target, video)
  }
  // 完全な再接続で公開し直せなかった映像も、同じトラックで公開し直す
  for (const video of [
    ...target.cameras.keys(),
    ...target.screenShares.keys()
  ]) {
    void target.runVideoOperation(() => republishVideo(target, video))
  }
  await recoverMicrophone(target)
}

/** ほかの参加者は何でも送れるので、スタンプとして読めないものは捨てる */
const parseStampMessage = (payload: Uint8Array) => {
  try {
    const data = JSON.parse(decoder.decode(payload)) as {
      type?: unknown
      message?: unknown
    } | null
    return data?.type === 'stamp' && typeof data.message === 'string'
      ? data.message
      : undefined
  } catch {
    return undefined
  }
}

function handleDataReceived(_target: CallSession, payload: Uint8Array) {
  const stampId = parseStampMessage(payload)
  if (stampId) qallMitt.emit('pushStamp', stampId)
}

function handleParticipantConnected(
  target: CallSession,
  participant: Participant
) {
  // 再接続の後には、前からいた人の参加も届き直す
  const isNew = target.participants.value.every(
    p => p.identity !== participant.identity
  )
  updateParticipants(target)
  if (!isNew || isSoundboardIdentity(participant.identity)) return
  target.playSound('qall_joined').catch(warnSound)
}

async function handleParticipantDisconnected(
  target: CallSession,
  participant: Participant
) {
  updateParticipants(target)
  target.speakerIdentities.value = target.speakerIdentities.value.filter(
    s => s.identity !== participant.identity
  )
  if (isSoundboardIdentity(participant.identity)) return
  // 自分が再接続するときも全員の退出が届き、直後に再接続中になる
  await Promise.resolve()
  if (target.isClosed || target.room.state !== ConnectionState.Connected) return
  target.playSound('qall_left').catch(warnSound)
}

// 効果音が鳴らせなくても通話は続ける
const warnSound = (e: unknown) => {
  // eslint-disable-next-line no-console
  console.warn('[Qall] failed to play a sound', e)
}

/** 終わった通話のイベントは、遅れて届いても捨てる */
const whileCurrent =
  <A extends unknown[]>(
    target: CallSession,
    handler: (target: CallSession, ...args: A) => void
  ) =>
  (...args: A) => {
    if (session.value === target) handler(target, ...args)
  }

/** 参加した後に、マイクを用意する。はじめから話せる人だけ、すぐに始める */
const prepareMicrophone = async (target: CallSession, canSpeak: boolean) => {
  if (canSpeak) {
    await startMicrophone(target)
    if (target.isClosed) return
  }
  // マイクを使わないときや、取れなかったときも、出力先を決める
  target.audioOutput.settleMicrophone()
}

/** 参加した後に、効果音を用意する。マイクの許可に答えない間も鳴らせるよう、マイクは待たない */
const prepareSoundEffects = (
  target: CallSession,
  microphonePrepared: Promise<void>
) => {
  try {
    const context = new AudioContext()
    target.mixerContext = context
    target.hold(resumeOnGesture(context))
    target.audioOutput.start(
      context,
      () => void startSoundEffects(target, context, microphonePrepared)
    )
  } catch (e) {
    warnSound(e)
  }
}

const startSoundEffects = async (
  target: CallSession,
  context: AudioContext,
  microphonePrepared: Promise<void>
) => {
  if (target.mixer) return
  try {
    const mixer = new AudioStreamMixer(context, rtcSettings.masterVolume.value)
    target.mixer = mixer
    await mixer.initializePromise
    // 操作の直後かマイクを使っている間しか音を出せないブラウザでは、マイクを待つ
    await Promise.race([context.resume(), microphonePrepared])
    if (target.isClosed) return
    await target.playSound('qall_start')
  } catch (e) {
    if (!target.isClosed) warnSound(e)
  }
}

/** 返ってこないと、ほかの通話にも参加できないままになる */
const JOIN_REQUEST_TIMEOUT_MS = 10000

/**
 * つながったら参加し終えたとする。マイクや効果音を待つと、音声が届いているのにミュートも退出もできない。
 * 途中で退出したら、失敗とせずに終わる
 */
const joinRoom = async (channelId: string, asWebinar: boolean = false) => {
  const audioOutput = new AudioOutput(
    () => rtcSettings.audioOutputDeviceId.value,
    notifySpeakerProblem
  )
  const newSession = new CallSession(
    channelId,
    // LiveKitはbeforeunloadで切断するので、ページに残る場合にも通話が切れてしまう
    new Room({
      dynacast: true,
      adaptiveStream: true,
      disconnectOnPageLeave: false
    }),
    audioOutput,
    new ReceivedAudio(audioOutput, rtcSettings.masterVolume.value),
    readMicrophoneSettings()
  )
  const newRoom = newSession.room
  let canSpeakFromStart: boolean
  void replaceSession(newSession, { silent: true })
  const isCurrent = () => session.value === newSession
  try {
    const options = { timeout: JOIN_REQUEST_TIMEOUT_MS }
    const endpoint = (await apis.getQallEndpoints(options)).data.endpoint
    const token = (await apis.getLiveKitToken(channelId, asWebinar, options))
      .data.token
    if (!isCurrent()) return

    // set up event listeners
    newRoom
      .on(
        RoomEvent.TrackSubscribed,
        whileCurrent(newSession, handleTrackSubscribed)
      )
      .on(
        RoomEvent.TrackUnsubscribed,
        whileCurrent(newSession, handleTrackUnsubscribed)
      )
      .on(
        RoomEvent.ActiveSpeakersChanged,
        whileCurrent(newSession, handleActiveSpeakerChange)
      )
      .on(RoomEvent.Disconnected, whileCurrent(newSession, handleDisconnect))
      .on(RoomEvent.Reconnected, whileCurrent(newSession, handleReconnected))
      .on(
        RoomEvent.LocalTrackUnpublished,
        whileCurrent(newSession, handleLocalTrackUnpublished)
      )
      .on(
        RoomEvent.LocalTrackPublished,
        whileCurrent(newSession, handleLocalTrackPublished)
      )
      .on(RoomEvent.DataReceived, whileCurrent(newSession, handleDataReceived))
      .on(
        RoomEvent.ParticipantAttributesChanged,
        whileCurrent(newSession, updateParticipants)
      )
      .on(
        RoomEvent.ParticipantConnected,
        whileCurrent(newSession, handleParticipantConnected)
      )
      .on(
        RoomEvent.ParticipantDisconnected,
        whileCurrent(newSession, handleParticipantDisconnected)
      )
      .on(
        RoomEvent.ParticipantPermissionsChanged,
        whileCurrent(newSession, handleParticipantPermissionsChanged)
      )
      .on(
        RoomEvent.RoomMetadataChanged,
        whileCurrent(newSession, handleRoomMetadataChanged)
      )

    // connect to room
    if (!isCurrent()) return
    await newRoom.connect(endpoint, token)
    if (!isCurrent()) {
      // 接続中に閉じられた場合、close()の切断は接続前に済んでいる
      void newRoom.disconnect().catch(() => undefined)
      return
    }
    // つながるまでの間に付与されていたら、後から付与されたときと同じく、本人が始める
    const wasGranted = newSession.canPublish.value
    newSession.canPublish.value =
      newRoom.localParticipant?.permissions?.canPublish ?? false
    canSpeakFromStart = newSession.canPublish.value && !wasGranted
    newSession.isWebinar.value = parseIsWebinar(newRoom.metadata)
    updateParticipants(newSession)
  } catch (e) {
    if (!isCurrent()) {
      await newSession.close({ silent: true })
      return
    }
    await leaveRoom({ silent: true })
    throw e
  }
  if (!isCurrent()) return
  if (newRoom.state === ConnectionState.Disconnected) {
    await leaveRoom({ silent: true })
    throw new Error('Disconnected while joining')
  }

  newSession.joined.value = true
  window.addEventListener('pagehide', handleDisconnect)
  prepareSoundEffects(
    newSession,
    prepareMicrophone(newSession, canSpeakFromStart)
  )
  if (asWebinar && !newSession.isWebinar.value) {
    addToast({
      type: 'info',
      text: '通話がすでに始まっていたため、ウェビナーではなく通常のQallとして参加しました',
      timeout: LONG_NOTICE_MS
    })
  }
}

watch(rtcSettings.masterVolume, v => {
  session.value?.mixer?.setMasterVolume(v)
  session.value?.receivedAudio.setMasterVolume(v)
})
// 変わる前の出力先で鳴らし始めないよう、すぐに伝える
watch(
  rtcSettings.audioOutputDeviceId,
  () => {
    session.value?.audioOutput.update()
  },
  { flush: 'sync' }
)

/**
 * sessionを置き換える唯一の場所。退出音を待つ間に次の通話へ参加しても触れないよう、先に切り離してから閉じる
 */
const replaceSession = async (
  next: CallSession | undefined,
  { silent }: { silent: boolean }
) => {
  const previous = session.value
  session.value = next
  window.removeEventListener('pagehide', handleDisconnect)
  await previous?.close({ silent })
}

async function leaveRoom({ silent = false }: { silent?: boolean } = {}) {
  await replaceSession(undefined, { silent })
}

const notifySpeakerProblem = (problem: SpeakerProblem) => {
  addInfoToast(
    problem === 'fallback'
      ? '設定されたスピーカーが使えないため、既定のスピーカーから再生します'
      : 'スピーカーを切り替えられませんでした。別のスピーカーを選んでください'
  )
}

const toggleMicTrack = async () => {
  const target = session.value
  if (!target) {
    addErrorToast('ルームが存在しません')
    return
  }
  await toggleMicrophone(target)
}

const isMicStarting = computed(
  () => session.value?.starting.microphone ?? false
)
const isCameraStarting = computed(() => session.value?.starting.camera ?? false)
const isScreenShareStarting = computed(
  () => session.value?.starting.screenShare ?? false
)

const localVideoPublications = computed(() =>
  Array.from(tracksMap.value.values()).flatMap(trackInfo =>
    !trackInfo.isRemote && trackInfo.trackPublication?.kind === Track.Kind.Video
      ? [trackInfo.trackPublication]
      : []
  )
)
// 再接続で公開し直せなかった映像も、止めるまではオンとして見せる
const isCameraOn = computed(
  () =>
    localVideoPublications.value.some(p => !isScreenShareSource(p.source)) ||
    (session.value?.cameras.size ?? 0) > 0
)
const isScreenSharing = computed(
  () =>
    localVideoPublications.value.some(p => isScreenShareSource(p.source)) ||
    (session.value?.screenShares.size ?? 0) > 0
)

const sessionForVideo = () => {
  const current = session.value
  if (!current) {
    addErrorToast('ルームが存在しません')
    return undefined
  }
  if (!current.room.localParticipant?.permissions?.canPublish) {
    addErrorToast('権限がありません')
    return undefined
  }
  return current
}

const addCameraTrack = async (
  deviceId?: string,
  backgroundType: BackgroundType = 'original',
  backgroundFile?: File,
  onOpened?: (deviceId: string | undefined) => void
): Promise<boolean> => {
  if (isCameraStarting.value) return false
  const target = sessionForVideo()
  if (!target) return false
  return await startCamera(target, {
    deviceId,
    backgroundType,
    backgroundFile,
    onOpened
  })
}

const addScreenShareTrack = async (): Promise<boolean> => {
  if (isScreenShareStarting.value) return false
  const target = sessionForVideo()
  if (!target) return false
  return await startScreenShare(target)
}

const stopVideo = async (kind: VideoKind) => {
  const target = session.value
  if (!target) return
  target.cancelStarts(kind)
  await stopVideos(target, kind)
}
const stopCamera = () => stopVideo('camera')
const stopScreenShare = () => stopVideo('screenShare')

const publishData = async (data: { type: 'stamp'; message: string }) => {
  const target = session.value
  if (!target) return
  const strData = JSON.stringify(data)
  const encoder = new TextEncoder()

  // publishData takes in a Uint8Array, so we need to convert it
  const encoded = encoder.encode(strData)
  await target.room.localParticipant.publishData(encoded, { reliable: true })
}
const decoder = new TextDecoder()

export const useLiveKitSDK = () => {
  return {
    session: shallowReadonly(session),
    joinRoom,
    leaveRoom,
    addScreenShareTrack,
    addCameraTrack,
    stopCamera,
    stopScreenShare,
    isCameraOn,
    isScreenSharing,
    isMicStarting,
    isCameraStarting,
    isScreenShareStarting,
    participants,
    receivedAudio,
    publishData,
    toggleMicTrack,
    tracksMap,
    screenShareTrackSidMap,
    speakerIdentities,
    isMicOn,
    canPublish,
    isWebinar,
    qallMitt
  }
}
