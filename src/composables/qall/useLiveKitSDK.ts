import { type Ref, computed, ref, shallowRef, toRaw, watch } from 'vue'

import type {
  LocalParticipant,
  LocalTrack,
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
import { isSoundboardIdentity, userIdFromIdentity } from '/@/lib/qall/identity'
import { configureLiveKitLogger } from '/@/lib/qall/livekitLogger'
import AudioStreamMixer from '/@/lib/webrtc/AudioStreamMixer'
import ExtendedAudioContext from '/@/lib/webrtc/ExtendedAudioContext'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useToastStore } from '/@/store/ui/toast'

import { CallSession } from './callSession'
import { type BackgroundType, startCamera } from './camera'
import {
  isScreenShareSource,
  releaseVideo,
  republishVideo,
  stopVideos,
  unpublishVideo,
  withdrawTrack,
  withdrawTracks
} from './localTracks'
import {
  recoverMicrophone,
  releaseMicrophone,
  startMicrophone,
  toggleMicrophone
} from './microphone'
import { resendScreenShareAttribute, startScreenShare } from './screenShare'

type QallEventMap = {
  pushStamp: string
  /** 退出の操作をせずに通話から切断された */
  disconnected: undefined
}
const { addErrorToast, addInfoToast } = useToastStore()
const qallMitt = mitt<QallEventMap>()
const rtcSettings = useRtcSettings()

configureLiveKitLogger()

export type TrackInfo = (
  | {
      isRemote: true
      trackPublication: RemoteTrackPublication
    }
  | {
      isRemote: false
      trackPublication: LocalTrackPublication | undefined
    }
) & {
  userId: string
  identity: string
}

const session = shallowRef<CallSession>()
const room = computed(() => session.value?.room)
const speakerIdentities = ref<{ identity: string; name?: string }[]>([])
const tracksMap: Ref<Map<string, TrackInfo>> = ref(new Map())
const participantIdentities = ref<string[]>([])
const localIdentity = ref('')
const canPublish = ref(false)
const isWebinar = ref(false)
/** 参加者の属性にある、画面共有の映像と音声のSIDの対応 */
const screenSharePairs = ref<Map<string, string>>(new Map())
// 終わった共有の対応が属性に残っていても、どちらも届いていなければ除く
const screenShareTrackSidMap = computed(
  () =>
    new Map(
      Array.from(screenSharePairs.value).filter(sids =>
        sids.some(sid => tracksMap.value.has(sid))
      )
    )
)
const isMicOn = computed(() => session.value?.isMicOn ?? false)
const audioOutput = computed(() => session.value?.audioOutput)

/**
 * 参加者の一覧と画面共有の対応を読み直す。
 * 参加・再接続したときにすでにある属性は変更として届かないので、変わった分だけでなく全員分を読む
 */
const updateParticipants = () => {
  const current = room.value
  const participants: Participant[] = current
    ? [current.localParticipant, ...current.remoteParticipants.values()]
    : []
  localIdentity.value = current?.localParticipant.identity ?? ''
  participantIdentities.value = participants
    .map(p => p.identity)
    .filter(identity => identity !== '' && !isSoundboardIdentity(identity))
  screenSharePairs.value = new Map(
    participants
      .flatMap(p => Object.entries(p.attributes))
      .filter(([, audioSid]) => audioSid !== '')
  )
}

function handleTrackSubscribed(
  track: RemoteTrack,
  publication: RemoteTrackPublication,
  participant: RemoteParticipant
) {
  if (track.kind === Track.Kind.Video || track.kind === Track.Kind.Audio) {
    // attach it to a new HTMLVideoElement or HTMLAudioElement
    tracksMap.value.set(publication.trackSid, {
      isRemote: true,
      trackPublication: publication,
      userId: userIdFromIdentity(participant.identity),
      identity: participant.identity
    })
  }
}

function handleTrackUnsubscribed(
  _track: RemoteTrack,
  publication: RemoteTrackPublication,
  _participant: RemoteParticipant
) {
  // remove tracks from all attached elements
  tracksMap.value.delete(publication.trackSid)
}

function handleLocalTrackUnpublished(
  publication: LocalTrackPublication,
  participant: LocalParticipant
) {
  // when local tracks are ended, update UI to remove them from rendering
  tracksMap.value.delete(publication.trackSid)
  // 再接続ではLiveKitが同じトラックを止めずに公開し直すので、止まったトラックだけ手放す
  const track = publication.track && toRaw(publication.track)
  const current = session.value
  if (!current || track?.mediaStreamTrack.readyState !== 'ended') return
  // ブラウザの共有停止などで映像だけ終わったら、同じ共有の音声も止めて取り下げる
  if (current.screenShares.has(track)) {
    const videoSid = publication.trackSid
    const [, ...rest] = current.stopVideoTrack(track)
    withdrawTracks(
      participant,
      rest,
      participant.attributes[videoSid] ? videoSid : undefined
    ).catch(e => {
      // eslint-disable-next-line no-console
      console.warn('[Qall] failed to withdraw the screen share audio', e)
    })
  }
  current.forgetTrack(track)
}

const parseIsWebinar = (metadata: string | undefined) => {
  if (!metadata) return false
  try {
    const parsed: unknown = JSON.parse(metadata)
    return (
      typeof parsed === 'object' &&
      parsed !== null &&
      'isWebinar' in parsed &&
      parsed.isWebinar === true
    )
  } catch {
    return false
  }
}

function handleRoomMetadataChanged(metadata: string) {
  isWebinar.value = parseIsWebinar(metadata)
}

async function handleParticipantPermissionsChanged(
  _prevPermissions: unknown,
  participant: Participant
) {
  const target = session.value
  if (!target || participant !== target.room.localParticipant) return
  const newCanPublish = participant.permissions?.canPublish ?? false
  if (newCanPublish === canPublish.value) return
  canPublish.value = newCanPublish
  target.permissionChanged = true
  target.cancelStarts('microphone')

  if (!newCanPublish) {
    addInfoToast('発言権限がなくなりました')
    void releaseMicrophone(target)
    void releaseVideo(target)
    return
  }
  // マイクの許可を求められる理由が分かるよう、先に知らせる
  addInfoToast('発言権限が付与されました。マイクをオンにすると話せます')
  const published = await startMicrophone(target, { startMuted: true })
  if (target.isClosed || published) return
  // 参加の途中で付いた権限なら、マイクを取れなかったことをここで伝える
  target.audioOutput.settleMicrophone()
}

function handleLocalTrackPublished(
  publication: LocalTrackPublication,
  participant: LocalParticipant
) {
  // when local tracks are ended, update UI to remove them from rendering
  if (!publication.track) return
  // 止めた後にLiveKitが公開し直してきたトラックは、映らないので取り下げる
  const track = toRaw(publication.track)
  if (track.mediaStreamTrack.readyState === 'ended') {
    void withdrawTrack(participant, track)
    return
  }
  tracksMap.value.set(publication.trackSid, {
    isRemote: false,
    trackPublication: publication,
    userId: userIdFromIdentity(participant.identity),
    identity: participant.identity
  })
  const current = session.value
  if (current) void resendScreenShareAttribute(current, track)
}

function handleActiveSpeakerChange(speakers: Participant[]) {
  // show UI indicators when participant is speaking
  speakerIdentities.value = speakers
}

// 自分で退出するときは先にsessionを外すので、ここに来るのは予期しない切断と、ページを離れたときだけ
function handleDisconnect() {
  const target = session.value
  // 参加の途中なら、参加の処理が失敗として扱う
  if (!target?.joined) return
  void replaceSession(undefined, { silent: true })
  qallMitt.emit('disconnected')
}

async function handleReconnected() {
  updateParticipants()
  const target = session.value
  if (!target) return
  // 接続が切れて送れなかった画面共有の対応を送り直す
  for (const video of target.screenShares.keys()) {
    void resendScreenShareAttribute(target, video)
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

function handleDataReceived(payload: Uint8Array<ArrayBufferLike>) {
  const data = JSON.parse(decoder.decode(payload))
  if (!data.type || !data.message) return
  if (data.type === 'stamp') {
    qallMitt.emit('pushStamp', data.message)
  }
}

function handleParticipantConnected(participant: Participant) {
  // 再接続の後には、前からいた人の参加も届き直す
  const isNew = !participantIdentities.value.includes(participant.identity)
  updateParticipants()
  if (!isNew || isSoundboardIdentity(participant.identity)) return
  session.value?.mixer?.playFileSource('qall_joined').catch(warnSound)
}

async function handleParticipantDisconnected(participant: Participant) {
  const target = session.value
  updateParticipants()
  if (isSoundboardIdentity(participant.identity)) return
  // 自分が再接続するときも全員の退出が届き、直後に再接続中になる
  await Promise.resolve()
  if (target?.isClosed || target?.room.state !== ConnectionState.Connected) {
    return
  }
  target.mixer?.playFileSource('qall_left').catch(warnSound)
}

// 効果音が鳴らせなくても通話は続ける
const warnSound = (e: unknown) => {
  // eslint-disable-next-line no-console
  console.warn('[Qall] failed to play a sound', e)
}

const whileCurrent =
  <A extends unknown[]>(target: CallSession, handler: (...args: A) => void) =>
  (...args: A) => {
    if (session.value === target) handler(...args)
  }

/** 参加した後に、マイクを用意する */
const prepareMicrophone = async (target: CallSession) => {
  // 参加の途中で発言権限が変わったなら、マイクは権限の変更の処理に任せる
  if (canPublish.value && !target.permissionChanged) {
    await startMicrophone(target)
    if (target.isClosed) return
  }
  // マイクを使わないときや、取れなかったときも、出力先を決める。
  // 権限の変更で用意している途中なら、そちらの許可を待つ
  if (!target.starting.microphone) target.audioOutput.settleMicrophone()
}

/** 参加した後に、効果音を用意する。マイクの許可に答えない間も鳴らせるよう、マイクは待たない */
const prepareSoundEffects = (
  target: CallSession,
  microphonePrepared: Promise<void>
) => {
  try {
    const context = new ExtendedAudioContext()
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
  context: ExtendedAudioContext,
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
    await mixer.playFileSource('qall_start')
  } catch (e) {
    if (!target.isClosed) warnSound(e)
  }
}

/**
 * つながったら参加し終えたとする。マイクや効果音を待つと、音声が届いているのにミュートも退出もできない
 *
 * @returns 参加できたか。参加の途中で退出した場合はfalse
 */
const joinRoom = async (
  roomName: string,
  asWebinar: boolean = false
): Promise<boolean> => {
  const newSession = new CallSession(
    // LiveKitはbeforeunloadで切断するので、ページに残る場合にも通話が切れてしまう
    new Room({
      dynacast: true,
      adaptiveStream: true,
      disconnectOnPageLeave: false
    }),
    new AudioOutput(
      () => rtcSettings.audioOutputDeviceId.value,
      notifySpeakerProblem
    )
  )
  const newRoom = newSession.room
  void replaceSession(newSession, { silent: true })
  const isCurrent = () => session.value === newSession
  try {
    const endpoint = (await apis.getQallEndpoints()).data.endpoint
    const token = (await apis.getLiveKitToken(roomName, asWebinar)).data.token
    if (!isCurrent()) return false

    // pre-warm connection, this can be called as early as your page is loaded
    //room.prepareConnection("https://livekit-test.trap.show:39357", token);
    await newRoom.prepareConnection(endpoint, token)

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
    if (!isCurrent()) return false
    await newRoom.connect(endpoint, token)
    if (!isCurrent()) {
      // 接続中に閉じられた場合、close()の切断は接続前に済んでいる
      await newRoom.disconnect()
      return false
    }
    canPublish.value =
      newRoom.localParticipant?.permissions?.canPublish ?? false
    isWebinar.value = parseIsWebinar(newRoom.metadata)
    updateParticipants()
    await newRoom.localParticipant.setAttributes({})
  } catch (e) {
    if (!isCurrent()) {
      await newSession.close({ silent: true })
      return false
    }
    await leaveRoom({ silent: true })
    throw e
  }
  if (!isCurrent()) return false
  if (newRoom.state === ConnectionState.Disconnected) {
    await leaveRoom({ silent: true })
    throw new Error('Disconnected while joining')
  }

  newSession.joined = true
  window.addEventListener('pagehide', handleDisconnect)
  prepareSoundEffects(newSession, prepareMicrophone(newSession))
  return true
}

watch(rtcSettings.masterVolume, v => {
  session.value?.mixer?.setMasterVolume(v)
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
 * 通話の表示状態を空に戻す。通話中だけ意味を持つ全体の状態は、ここで必ず戻す
 */
const resetCallView = () => {
  speakerIdentities.value = []
  tracksMap.value.clear()
  screenSharePairs.value.clear()
  participantIdentities.value = []
  localIdentity.value = ''
  canPublish.value = false
  isWebinar.value = false
}

/**
 * sessionを置き換える唯一の場所。退出音を待つ間に次の通話へ参加しても触れないよう、先に切り離してから閉じる
 */
const replaceSession = async (
  next: CallSession | undefined,
  { silent }: { silent: boolean }
) => {
  const previous = session.value
  session.value = next
  resetCallView()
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
      : 'スピーカーを切り替えられませんでした'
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
  device?: MediaDeviceInfo,
  backgroundType: BackgroundType = 'original',
  backgroundFile?: File
): Promise<boolean> => {
  if (isCameraStarting.value) return false
  const target = sessionForVideo()
  if (!target) return false
  return await startCamera(target, { device, backgroundType, backgroundFile })
}

const addScreenShareTrack = async (): Promise<boolean> => {
  if (isScreenShareStarting.value) return false
  const target = sessionForVideo()
  if (!target) return false
  return await startScreenShare(target)
}

const runVideoStop = async (stop: (target: CallSession) => Promise<void>) => {
  const target = session.value
  if (!target) return
  try {
    await stop(target)
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e)
    // 退出で取り下げが打ち切られただけなら知らせない
    if (target.isClosed) return
    addErrorToast('映像の停止に失敗しました')
  }
}

const removeVideoTrack = (localpublication: LocalTrackPublication) =>
  runVideoStop(target => unpublishVideo(target, localpublication))

const stopCamera = () => {
  session.value?.cancelStarts('camera')
  return runVideoStop(target => stopVideos(target, 'camera'))
}
const stopScreenShare = () => {
  session.value?.cancelStarts('screenShare')
  return runVideoStop(target => stopVideos(target, 'screenShare'))
}

const setLocalTrackMute = async (track: LocalTrack, muted: boolean) => {
  if (muted) {
    await track.mute()
  } else {
    await track.unmute()
  }
}

const setTrackEnabled = (
  publication: RemoteTrackPublication,
  muted: boolean
) => {
  publication.setEnabled(!muted)
}

const publishData = async (data: { type: 'stamp'; message: string }) => {
  if (!room.value) return
  const strData = JSON.stringify(data)
  const encoder = new TextEncoder()

  // publishData takes in a Uint8Array, so we need to convert it
  const encoded = encoder.encode(strData)
  await room.value.localParticipant.publishData(encoded, { reliable: true })
}
const decoder = new TextDecoder()

export const useLiveKitSDK = () => {
  return {
    joinRoom,
    leaveRoom,
    addScreenShareTrack,
    addCameraTrack,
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
    audioOutput,
    publishData,
    setTrackEnabled,
    setLocalTrackMute,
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
