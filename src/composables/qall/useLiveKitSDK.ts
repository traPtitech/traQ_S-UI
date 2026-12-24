import { type Ref, computed, ref, shallowRef, toRaw, watch } from 'vue'

import {
  VirtualBackgroundProcessor,
  type VirtualBackgroundProcessorOptions
} from '@shiguredo/virtual-background'
import type {
  LocalParticipant,
  LocalTrack,
  LocalTrackPublication,
  LocalVideoTrack,
  Participant,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication
} from 'livekit-client'
import {
  AudioPresets,
  ConnectionState,
  LocalAudioTrack,
  Room,
  RoomEvent,
  Track,
  createLocalScreenTracks
} from 'livekit-client'
import mitt from 'mitt'

import apis from '/@/lib/apis'
import { checkAudioWorkletSupport } from '/@/lib/dom/browser'
import { AudioOutput, type SpeakerProblem } from '/@/lib/qall/audioOutput'
import { CameraTrack } from '/@/lib/qall/cameraTrack'
import { isSoundboardIdentity, userIdFromIdentity } from '/@/lib/qall/identity'
import { configureLiveKitLogger } from '/@/lib/qall/livekitLogger'
import AudioStreamMixer from '/@/lib/webrtc/AudioStreamMixer'
import ExtendedAudioContext from '/@/lib/webrtc/ExtendedAudioContext'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useToastStore } from '/@/store/ui/toast'

import { CallSession } from './callSession'

const virtualBackgroundAssetsPath =
  'https://cdn.jsdelivr.net/npm/@shiguredo/virtual-background@latest/dist'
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
    void target.releaseMicrophone()
    void releaseVideo(target)
    return
  }
  // マイクの許可を求められる理由が分かるよう、先に知らせる
  addInfoToast('発言権限が付与されました。マイクをオンにすると話せます')
  const published = await addMicTrack({ startMuted: true })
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
    ...target.cameraProcessors.keys(),
    ...target.screenShares.keys()
  ]) {
    void target.runVideoOperation(() => republishVideo(target, video))
  }
  // 完全な再接続でマイクを公開し直せなかったら、同じトラックで公開し直す
  const { micTrack } = target
  if (!micTrack) return
  if (await republishMicrophone(target, micTrack)) return
  if (target.isClosed || target.micTrack !== micTrack || micTrack.isMuted) {
    return
  }
  await turnOffMicrophone(
    target,
    '再接続でマイクを共有できなかったため、マイクをオフにしました'
  )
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

/**
 * 参加した後に、マイクと効果音を用意する
 */
const startCallAudio = async (target: CallSession) => {
  try {
    // 参加の途中で発言権限が変わったなら、マイクは権限の変更の処理に任せる
    if (canPublish.value && !target.permissionChanged) {
      await addMicTrack()
      if (target.isClosed) return
    }
    // マイクを使わないときも出力先を決める。権限の変更で用意している途中なら、そちらの許可を待つ
    if (!target.starting.microphone) target.audioOutput.settleMicrophone()
    const context = new ExtendedAudioContext()
    target.mixerContext = context
    target.audioOutput.start(
      context,
      () => void startSoundEffects(target, context)
    )
  } catch (e) {
    warnSound(e)
  }
}

const startSoundEffects = async (
  target: CallSession,
  context: ExtendedAudioContext
) => {
  if (target.mixer) return
  try {
    const mixer = new AudioStreamMixer(context, rtcSettings.masterVolume.value)
    target.mixer = mixer
    await mixer.initializePromise
    if (target.isClosed) return
    await mixer.playFileSource('qall_start')
  } catch (e) {
    warnSound(e)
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
  void startCallAudio(newSession)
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
const screenShareTracks = computed(() =>
  Array.from(screenShareTrackSidMap.value.entries())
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
      : '設定されたスピーカーに切り替えられませんでした'
  )
}

/** 選んだマイクがなければ既定のマイクを取る。要らなくなっていたら取り直さない */
const getMicrophoneStream = async (
  browserSuppression: boolean,
  isWanted: () => boolean
) => {
  const { audioInputDeviceId } = rtcSettings
  const constraints = (deviceId: string): MediaTrackConstraints => ({
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    autoGainControl: true,
    echoCancellation: true,
    noiseSuppression: browserSuppression
  })

  const deviceId = audioInputDeviceId.value
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: constraints(deviceId)
    })
    return { stream, usedFallback: false }
  } catch (e) {
    const name = (e as { name?: unknown } | null)?.name
    const isDeviceMissing =
      name === 'OverconstrainedError' || name === 'NotFoundError'
    if (!deviceId || !isDeviceMissing || !isWanted()) throw e
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: constraints('')
  })
  return { stream, usedFallback: true }
}

const warnSuppressor = (e: unknown) => {
  // eslint-disable-next-line no-console
  console.warn('[Qall] failed to load the noise suppressor', e)
  return undefined
}

/** 読み込めなければ、加工なしでマイクを使う */
const createSuppressorNode = async (
  context: AudioContext,
  suppressor: 'rnnoise' | 'speex'
) => {
  try {
    const { createRnnoiseNode, createSpeexNode } =
      await import('/@/lib/webrtc/noiseSuppressorNodes')
    return suppressor === 'rnnoise'
      ? await createRnnoiseNode(context)
      : await createSpeexNode(context)
  } catch (e) {
    return warnSuppressor(e)
  }
}

const createNoiseGate = async (context: AudioContext, threshold: number) => {
  try {
    const { createNoiseGateNode } =
      await import('/@/lib/webrtc/noiseSuppressorNodes')
    return await createNoiseGateNode(context, threshold)
  } catch (e) {
    return warnSuppressor(e)
  }
}

/**
 * 使っているマイクが外れたら、別のマイクにつなぎ替えて同じトラックで送り続ける。
 * 引き取る前に外れていたら、すぐにつなぎ替える
 */
const watchMicrophone = (target: CallSession, stream: MediaStream) => {
  const track = stream.getAudioTracks()[0]
  if (!track) return
  if (track.readyState === 'ended') {
    void switchMicrophone(target, stream)
    return
  }
  track.addEventListener('ended', () => void switchMicrophone(target, stream), {
    once: true
  })
}

/** 外れたマイクの代わりに、別のマイクを同じ加工につなぐ。つなげたか */
const reconnectMicrophone = async (target: CallSession, ended: MediaStream) => {
  const isStillUsed = () => !target.isClosed && target.micStream === ended
  const context = target.micContext
  const input = target.micInput
  if (!isStillUsed() || !context || !input) return false
  let stream: MediaStream | undefined
  try {
    stream = (
      await getMicrophoneStream(target.micBrowserSuppression, isStillUsed)
    ).stream
    if (!isStillUsed()) {
      stream.getTracks().forEach(track => track.stop())
      return false
    }
    const source = context.createMediaStreamSource(stream)
    source.connect(input)
    target.replaceMicrophoneSource(stream, source)
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to switch the microphone', e)
    stream?.getTracks().forEach(track => track.stop())
    return false
  }
  watchMicrophone(target, stream)
  return true
}

const switchMicrophone = async (target: CallSession, ended: MediaStream) => {
  const switched = await reconnectMicrophone(target, ended)
  if (target.isClosed) return
  if (switched) {
    addInfoToast('マイクが外れたため、別のマイクに切り替えました')
    return
  }
  if (target.micStream !== ended) return
  await turnOffMicrophone(
    target,
    'マイクが使えなくなりました。マイクを確認してください'
  )
}

/** 送れる音がないので、ミュートとして見せる */
const turnOffMicrophone = async (target: CallSession, message: string) => {
  addErrorToast(message)
  await target.micTrack?.mute().catch(() => undefined)
}

const microphonePublishOptions = {
  audioPreset: AudioPresets.speech,
  forceStereo: true,
  red: false,
  dtx: false
}

const isPublished = (target: CallSession, track: LocalTrack) =>
  Array.from(target.room.localParticipant.trackPublications.values()).some(
    publication => publication.track === track
  )

const publishVideoMedia = (target: CallSession, track: LocalTrack) =>
  target.room.localParticipant.publishTrack(
    track,
    track.kind === Track.Kind.Video
      ? { simulcast: true }
      : {
          audioPreset: AudioPresets.musicHighQualityStereo,
          dtx: false,
          red: false
        }
  )

/** 公開されていない映像と共有の音声を、同じトラックで公開し直す。できなければ止める */
const republishVideo = async (target: CallSession, video: LocalTrack) => {
  const { localParticipant } = target.room
  const isStillUsed = () =>
    !target.isClosed &&
    (target.cameraProcessors.has(video) || target.screenShares.has(video))
  for (const track of [video, target.screenShares.get(video)]) {
    if (!isStillUsed()) return
    if (!track || isPublished(target, track)) continue
    try {
      await publishVideoMedia(target, track)
    } catch (e) {
      if (!isStillUsed()) return
      // eslint-disable-next-line no-console
      console.warn('[Qall] failed to republish the video', e)
      addErrorToast('再接続で映像を共有できなかったため、共有を止めました')
      await withdrawTracks(
        localParticipant,
        target.stopVideoTrack(video)
      ).catch(e => {
        // eslint-disable-next-line no-console
        console.warn('[Qall] failed to withdraw the video', e)
      })
      return
    }
    if (!isStillUsed()) {
      track.stop()
      await withdrawTrack(localParticipant, track)
    }
  }
}

/** 公開されていないマイクを、加工済みの同じトラックで公開し直す。公開されているか */
const republishMicrophone = async (
  target: CallSession,
  micTrack: LocalAudioTrack
) => {
  const isStillUsed = () => !target.isClosed && target.micTrack === micTrack
  if (!isStillUsed()) return false
  if (isPublished(target, micTrack)) return true
  if (!target.room.localParticipant.permissions?.canPublish) return false
  try {
    await target.room.localParticipant.publishTrack(
      micTrack,
      microphonePublishOptions
    )
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to republish the microphone', e)
    return false
  }
  return isStillUsed()
}

/**
 * @returns 公開できたか
 */
const addMicTrack = async ({
  startMuted = false
}: { startMuted?: boolean } = {}): Promise<boolean> => {
  const target = session.value
  let context: AudioContext | undefined
  let stream: MediaStream | undefined
  let livekitAudioTrack: LocalAudioTrack | undefined
  // 公開してsessionが引き取るまでは、ここで持つ。
  // contextを閉じて終わったトラックをLiveKitが取り直さないよう、先にトラックを止める
  const discard = () => {
    livekitAudioTrack?.stop()
    stream?.getTracks().forEach(track => track.stop())
    context?.close().catch(() => undefined)
  }
  const cancel = () => {
    discard()
    target?.audioOutput.settleMicrophone()
  }
  // 発言権限がなくなったら、公開を待たずにここで止める
  const { isCancelled, finish } = target?.start('microphone', cancel) ?? {
    isCancelled: () => true,
    finish: (): void => undefined
  }
  const isCurrent = () => !!target && !isCancelled()
  // 権限が変わった・すでに公開しているときは公開しない
  const canStillPublish = () =>
    isCurrent() &&
    !!target?.room.localParticipant?.permissions?.canPublish &&
    !target.micTrack &&
    !target.room.localParticipant.getTrackPublication(Track.Source.Microphone)

  const { noiseSuppression, noiseGateThreshold } = rtcSettings
  try {
    if (!target || !canStillPublish()) return false

    const suppressor = noiseSuppression.value
    const usesSuppressor = suppressor === 'rnnoise' || suppressor === 'speex'
    const usesNoiseGate = noiseGateThreshold.value > -100
    const canProcess = checkAudioWorkletSupport()

    context = new AudioContext()
    // 読み込めなかったら、マイクを取るときにブラウザのノイズ抑制を頼む
    const suppressorNode =
      canProcess && usesSuppressor
        ? await createSuppressorNode(context, suppressor)
        : undefined
    const noiseGateNode =
      canProcess && usesNoiseGate
        ? await createNoiseGate(context, noiseGateThreshold.value)
        : undefined
    if (!canStillPublish()) {
      discard()
      return false
    }
    const browserSuppression =
      suppressor === 'browser' || (usesSuppressor && !suppressorNode)
    const { stream: acquired, usedFallback } = await getMicrophoneStream(
      browserSuppression,
      canStillPublish
    )
    stream = acquired
    // 参加に時間がかかると、マイクを使い始めるまで止まったままのブラウザがある
    context.resume().catch(() => undefined)
    target.audioOutput.settleMicrophone()
    if (!canStillPublish()) {
      discard()
      return false
    }
    const source = context.createMediaStreamSource(stream)
    const destination = context.createMediaStreamDestination()
    const nodes: AudioNode[] = [
      suppressorNode,
      noiseGateNode,
      destination
    ].filter(node => node !== undefined)
    let lastNode: AudioNode = source
    for (const node of nodes) {
      lastNode.connect(node)
      lastNode = node
    }

    const audioTrack = destination.stream.getAudioTracks()[0]
    if (!audioTrack) {
      throw new Error('Failed to get audio track')
    }

    // 再接続でLiveKitがマイクを取り直すと加工を通らなくなるので、自前のトラックとして渡す
    livekitAudioTrack = new LocalAudioTrack(audioTrack, undefined, true)
    livekitAudioTrack.source = Track.Source.Microphone

    if (startMuted) {
      await livekitAudioTrack.mute()
    }
    if (!canStillPublish()) {
      discard()
      return false
    }
    // Publish the processed stream
    await target.room.localParticipant.publishTrack(
      livekitAudioTrack,
      microphonePublishOptions
    )
    if (
      !isCurrent() ||
      !target.room.localParticipant.permissions?.canPublish ||
      // 同時に始まった別の公開が先に引き取っていたら、こちらを取り下げる
      !!target.micTrack
    ) {
      discard()
      await withdrawTrack(target.room.localParticipant, livekitAudioTrack)
      return false
    }
    target.adoptMicrophone({
      context,
      stream,
      track: livekitAudioTrack,
      source,
      input: nodes[0] ?? destination,
      browserSuppression
    })
    if (
      canProcess &&
      usesSuppressor &&
      !suppressorNode &&
      target.markNotified('suppressorFailed')
    ) {
      addInfoToast(
        'ノイズ抑制を読み込めなかったため、ブラウザのノイズ抑制を使います'
      )
    }
    // 使わなかった代わりのマイクは知らせない
    if (usedFallback && target.markNotified('missingMicrophone')) {
      addInfoToast(
        '設定されたマイクが見つからないため、既定のマイクを使用します'
      )
    }
    watchMicrophone(target, stream)
    return true
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e)
    discard()
    if (!isCurrent()) return false
    if (e instanceof DOMException && e.name === 'NotAllowedError') {
      addErrorToast(
        'マイクの使用が許可されていません。ブラウザの設定を確認してください'
      )
    } else {
      addErrorToast('マイクの共有に失敗しました')
    }
    return false
  } finally {
    finish()
  }
}
const toggleMicTrack = async () => {
  const target = session.value
  if (!target) {
    addErrorToast('ルームが存在しません')
    return
  }
  const micTrack = target.micTrack
  const input = target.micStream
  // 用意している途中なら取り消す。用意できなかったマイクは、用意し直す
  if (!micTrack) {
    if (target.starting.microphone) target.cancelStarts('microphone')
    else await addMicTrack()
    return
  }
  const muting = !micTrack.isMuted
  // 電話などで止められたcontextは、操作しないと動かないことがある
  target.micContext?.resume().catch(() => undefined)
  // 外れたマイクの代わりがなかったときは、つなぎ直してから戻す
  if (
    !muting &&
    input?.getAudioTracks().every(track => track.readyState === 'ended')
  ) {
    if (!(await reconnectMicrophone(target, input))) {
      if (target.isClosed || target.micTrack !== micTrack) return
      addErrorToast('マイクが使えません。マイクを確認してください')
      return
    }
  }
  // 再接続で公開し直せなかったときは、同じトラックで公開し直してから戻す
  if (!muting && !(await republishMicrophone(target, micTrack))) {
    if (target.isClosed || target.micTrack !== micTrack) return
    addErrorToast('マイクの共有に失敗しました')
    return
  }
  try {
    if (muting) {
      await micTrack.mute()
    } else {
      await micTrack.unmute()
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e)
    if (target.isClosed) return
    addErrorToast(
      muting
        ? 'マイクのミュートに失敗しました'
        : 'マイクのミュートの解除に失敗しました'
    )
  }
}

const isMicStarting = computed(
  () => session.value?.starting.microphone ?? false
)
const isCameraStarting = computed(() => session.value?.starting.camera ?? false)
const isScreenShareStarting = computed(
  () => session.value?.starting.screenShare ?? false
)

const isScreenShareSource = (source: Track.Source) =>
  source === Track.Source.ScreenShare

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
    (session.value?.cameraProcessors.size ?? 0) > 0
)
const isScreenSharing = computed(
  () =>
    localVideoPublications.value.some(p => isScreenShareSource(p.source)) ||
    (session.value?.screenShares.size ?? 0) > 0
)

const withdrawTrack = (participant: LocalParticipant, track: LocalTrack) =>
  participant.unpublishTrack(track, true).catch(e => {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to withdraw a track', e)
  })

/**
 * 手元で止めたトラックの公開を取り下げる。どれかが失敗しても残りを試してから投げる
 */
/** 取り下げを待ってから対応を消すが、返ってこなくてもこれだけ待ったら消す */
const WITHDRAWAL_WAIT_MS = 3000

const withdrawTracks = async (
  participant: LocalParticipant,
  tracks: LocalTrack[],
  attributeToClear?: string
) => {
  const withdrawals = Promise.allSettled(
    tracks.map(t => participant.unpublishTrack(t, true))
  )
  let clearing: Promise<unknown> = Promise.resolve()
  if (attributeToClear) {
    // 先に消すと、相手には取り下げが届くまで共有の音声が別の参加者に見える
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      withdrawals,
      new Promise(resolve => {
        timer = setTimeout(resolve, WITHDRAWAL_WAIT_MS)
      })
    ])
    clearTimeout(timer)
    clearing = participant.setAttributes({ [attributeToClear]: '' })
  }
  const results = await Promise.allSettled([withdrawals, clearing])
  const failure = [
    ...(results[0].status === 'fulfilled' ? results[0].value : []),
    results[1]
  ].find(r => r.status === 'rejected')
  if (failure) throw failure.reason
}

/**
 * 再接続で公開し直すとSIDが変わるので、画面共有の映像と音声がそろったら対応を送り直す
 */
const resendScreenShareAttribute = async (
  target: CallSession,
  track: LocalTrack
) => {
  const pair = Array.from(target.screenShares).find(
    ([video, audio]) => video === track || audio === track
  )
  const [video, audio] = pair ?? []
  if (!video || !audio) return
  const participant = target.room.localParticipant
  const isPublished = (t: LocalTrack) => {
    const published = t.sid && participant.trackPublications.get(t.sid)?.track
    return !!published && toRaw(published) === t
  }
  const videoSid = video.sid
  const audioSid = audio.sid
  if (!videoSid || !audioSid || !isPublished(video) || !isPublished(audio)) {
    return
  }
  if (participant.attributes[videoSid] === audioSid) return
  const staleKeys = Object.keys(participant.attributes).filter(
    key =>
      participant.attributes[key] && !participant.trackPublications.has(key)
  )
  try {
    await participant.setAttributes({
      ...Object.fromEntries(staleKeys.map(key => [key, ''])),
      [videoSid]: audioSid
    })
    if (target.isClosed) return
    if (target.screenShares.get(video) !== audio) {
      await participant.setAttributes({ [videoSid]: '' })
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to resend the screen share attribute', e)
  }
}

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

type BackgroundType = 'original' | 'blur' | 'file' | 'screen'

type CameraMedia = {
  track: MediaStreamVideoTrack
  processor: VirtualBackgroundProcessor
  backgroundImageSrc?: MediaStream
  disposeBackground?: () => void
  localTrack: LocalVideoTrack
}

const stopCameraMedia = ({
  track,
  processor,
  backgroundImageSrc,
  disposeBackground,
  localTrack
}: Partial<CameraMedia>) => {
  processor?.stopProcessing()
  track?.stop()
  backgroundImageSrc?.getTracks().forEach(t => t.stop())
  disposeBackground?.()
  localTrack?.stop()
}

const waitForVideo = (video: HTMLVideoElement) =>
  new Promise<HTMLVideoElement>((resolve, reject) => {
    video.addEventListener(
      'loadedmetadata',
      () => {
        video.play().catch(e => {
          // eslint-disable-next-line no-console
          console.warn('[Qall] failed to play the background video', e)
        })
        resolve(video)
      },
      { once: true }
    )
    video.addEventListener(
      'error',
      () => reject(video.error ?? new Error('Failed to load the video')),
      { once: true }
    )
  })

const createVideoBackground = async (
  media: Partial<CameraMedia>,
  video: HTMLVideoElement,
  release?: () => void
) => {
  const background: { drawing?: ReturnType<typeof drawVideoToCanvas> } = {}
  // 読み込み中に片付けると、動画はloadedmetadataもerrorも出さない
  let abandon = (): void => undefined
  const disposed = new Promise<never>((_, reject) => {
    abandon = () => reject(new Error('The background video was disposed'))
  })
  media.disposeBackground = () => {
    background.drawing?.dispose()
    video.pause()
    video.removeAttribute('src')
    video.srcObject = null
    video.load()
    release?.()
    abandon()
  }
  await Promise.race([waitForVideo(video), disposed])
  if (!video.videoWidth || !video.videoHeight) {
    throw new Error('The background video has no picture')
  }
  background.drawing = drawVideoToCanvas(video)
  return background.drawing.canvas
}

const createFileBackground = async (
  media: Partial<CameraMedia>,
  file: File
) => {
  if (file.type.startsWith('image/')) {
    const imageBitmap = await createImageBitmap(file)
    media.disposeBackground = () => imageBitmap.close()
    return imageBitmap
  }
  if (file.type.startsWith('video/')) {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.src = url
    video.muted = true
    video.loop = true
    return await createVideoBackground(media, video, () =>
      URL.revokeObjectURL(url)
    )
  }
  throw new Error(`Unsupported background file type: ${file.type}`)
}

/** 背景を選んでいるのに実際の背景を映さないよう、用意できなければ投げる */
const prepareBackground = async (
  media: Partial<CameraMedia>,
  type: BackgroundType,
  file: File | undefined
): Promise<VirtualBackgroundProcessorOptions> => {
  if (type === 'original') return {}
  if (type === 'blur') return { blurRadius: 10 }
  if (type === 'file') {
    if (!file) throw new Error('The background file is not selected')
    return { backgroundImage: await createFileBackground(media, file) }
  }
  if (!media.backgroundImageSrc) {
    throw new Error('The background screen is not selected')
  }
  const video = document.createElement('video')
  video.srcObject = media.backgroundImageSrc
  video.autoplay = true
  video.muted = true
  return { backgroundImage: await createVideoBackground(media, video) }
}

const acquireCamera = async (
  media: Partial<CameraMedia>,
  isCancelled: () => boolean,
  videoInputDevice: MediaDeviceInfo | undefined,
  backgroundType: BackgroundType,
  backgroundFile: File | undefined
): Promise<CameraMedia | undefined> => {
  try {
    // 画面選択はクリック直後でないと開けないので、カメラの許可より先に始める
    if (backgroundType === 'screen') {
      try {
        media.backgroundImageSrc = await navigator.mediaDevices.getDisplayMedia(
          { video: true }
        )
      } catch (e) {
        // 画面選択を閉じただけなら知らせない
        if (
          e instanceof DOMException &&
          (e.name === 'NotAllowedError' || e.name === 'AbortError')
        ) {
          return undefined
        }
        throw e
      }
      if (isCancelled()) {
        stopCameraMedia(media)
        return undefined
      }
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: videoInputDevice?.deviceId }
    })
    const track = stream.getVideoTracks()[0]
    media.track = track
    if (isCancelled()) {
      stopCameraMedia(media)
      return undefined
    }
    if (!track) {
      stopCameraMedia(media)
      addErrorToast('映像が取得できませんでした')
      return undefined
    }
    const processor = new VirtualBackgroundProcessor(
      virtualBackgroundAssetsPath
    )
    media.processor = processor
    const options = await prepareBackground(
      media,
      backgroundType,
      backgroundFile
    )
    if (isCancelled()) {
      stopCameraMedia(media)
      return undefined
    }
    const processedTrack = await processor.startProcessing(track, options)
    const localTrack = new CameraTrack(processedTrack)
    media.localTrack = localTrack
    if (isCancelled()) {
      stopCameraMedia(media)
      return undefined
    }
    return {
      track,
      processor,
      backgroundImageSrc: media.backgroundImageSrc,
      disposeBackground: media.disposeBackground,
      localTrack
    }
  } catch (e) {
    stopCameraMedia(media)
    if (isCancelled()) return undefined
    // eslint-disable-next-line no-console
    console.error(e)
    addErrorToast('カメラの共有に失敗しました')
    return undefined
  }
}

const publishCamera = async (
  target: CallSession,
  media: CameraMedia,
  isCancelled: () => boolean
) => {
  if (isCancelled()) {
    stopCameraMedia(media)
    return false
  }
  const { localParticipant } = target.room
  const giveUp = async () => {
    stopCameraMedia(media)
    await withdrawTrack(localParticipant, media.localTrack)
    return false
  }
  try {
    await publishVideoMedia(target, media.localTrack)
  } catch (e) {
    await giveUp()
    // 取り消しで止めたトラックの公開が失敗しても知らせない
    if (target.isClosed || isCancelled()) return false
    // eslint-disable-next-line no-console
    console.error(e)
    addErrorToast('カメラの共有に失敗しました')
    return false
  }
  if (isCancelled() || !media.localTrack.sid) return await giveUp()
  target.cameraProcessors.set(media.localTrack, {
    processor: media.processor,
    track: media.track,
    backgroundImageSrc: media.backgroundImageSrc,
    disposeBackground: media.disposeBackground
  })
  return watchCamera(target, media)
}

/** カメラが外れたら止める。引き取る前に外れていたら、すぐに止める。動いているか */
const watchCamera = (target: CallSession, media: CameraMedia) => {
  const { track, localTrack } = media
  if (track.readyState === 'ended') {
    void stopEndedCamera(target, localTrack)
    return false
  }
  track.addEventListener(
    'ended',
    () => void stopEndedCamera(target, localTrack),
    { once: true }
  )
  return true
}

/** カメラが外れると加工した映像は止まったままになるので、カメラを止める */
const stopEndedCamera = async (target: CallSession, localTrack: LocalTrack) => {
  if (target.isClosed || !target.cameraProcessors.has(localTrack)) return
  addErrorToast('カメラが使えなくなったため、カメラを止めました')
  const tracks = target.stopVideoTrack(localTrack)
  await withdrawTracks(target.room.localParticipant, tracks).catch(e => {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to withdraw the ended camera', e)
  })
}

const addCameraTrack = async (
  videoInputDevice?: MediaDeviceInfo,
  backgroundType: BackgroundType = 'original',
  backgroundFile?: File
): Promise<boolean> => {
  if (isCameraStarting.value) return false
  const target = sessionForVideo()
  if (!target) return false
  const pending: Partial<CameraMedia> = {}
  const { isCancelled, finish } = target.start('camera', () =>
    stopCameraMedia(pending)
  )
  try {
    const media = await acquireCamera(
      pending,
      isCancelled,
      videoInputDevice,
      backgroundType,
      backgroundFile
    )
    if (!media) return false
    return await target.runVideoOperation(() =>
      publishCamera(target, media, isCancelled)
    )
  } finally {
    finish()
  }
}

const drawVideoToCanvas = (video: HTMLVideoElement) => {
  const canvas = new OffscreenCanvas(video.videoWidth, video.videoHeight)
  const canvasCtx = canvas.getContext('2d', {
    desynchronized: true
  })
  if (!canvasCtx) throw new Error('Failed to create a canvas context')
  let frame = 0
  let disposed = false
  const updateCanvas = () => {
    if (disposed) return
    canvasCtx.drawImage(video, 0, 0)
    frame = requestAnimationFrame(updateCanvas)
  }
  updateCanvas()
  return {
    canvas,
    dispose: () => {
      disposed = true
      cancelAnimationFrame(frame)
    }
  }
}

const publishScreenShare = async (
  target: CallSession,
  localTracks: LocalTrack[],
  isCancelled: () => boolean
) => {
  const { localParticipant } = target.room
  const { screenShares } = target
  const publishedTracks: LocalTrack[] = []
  const videoTrack = localTracks.find(t => t.kind === Track.Kind.Video)
  const audioTrack = localTracks.find(t => t.kind === Track.Kind.Audio)
  const shouldAbort = () =>
    isCancelled() ||
    (!!videoTrack?.sid &&
      !localParticipant.trackPublications.has(videoTrack.sid))
  const abort = async (attributeToClear?: string) => {
    localTracks.forEach(t => target.stopVideoTrack(t))
    await withdrawTracks(
      localParticipant,
      publishedTracks,
      attributeToClear
    ).catch(e => {
      // eslint-disable-next-line no-console
      console.warn('[Qall] failed to withdraw the screen share', e)
    })
    return false
  }
  // 時間切れで失敗しても、サーバーには届いていることがある
  let sentAttribute: string | undefined

  try {
    for (const t of localTracks) {
      if (shouldAbort()) return await abort()
      await publishVideoMedia(target, t)
      publishedTracks.push(t)
    }
    if (shouldAbort()) return await abort()
    // 停止が属性の反映を待たずに音声も止められるよう、公開できたら一組で持つ
    if (videoTrack) screenShares.set(videoTrack, audioTrack)

    const videoSid = videoTrack?.sid
    const audioSid = audioTrack?.sid
    if (audioTrack && audioSid && videoSid) {
      sentAttribute = videoSid
      await localParticipant.setAttributes({ [videoSid]: audioSid })
      if (shouldAbort()) return await abort(videoSid)
    }
    return true
  } catch (e) {
    await abort(sentAttribute)
    // 取り消しで止めたトラックの公開が失敗しても知らせない
    if (target.isClosed || isCancelled()) return false
    // eslint-disable-next-line no-console
    console.error(e)
    addErrorToast('スクリーン共有に失敗しました')
    return false
  }
}

const addScreenShareTrack = async (): Promise<boolean> => {
  if (isScreenShareStarting.value) return false
  const target = sessionForVideo()
  if (!target) return false
  let localTracks: LocalTrack[] = []
  const { isCancelled, finish } = target.start('screenShare', () =>
    localTracks.forEach(t => t.stop())
  )
  try {
    try {
      localTracks = await createLocalScreenTracks({
        audio: {
          channelCount: 2,
          autoGainControl: false,
          noiseSuppression: false,
          echoCancellation: false,
          voiceIsolation: false
        }
      })
    } catch (e) {
      if (
        e instanceof DOMException &&
        (e.name === 'NotAllowedError' || e.name === 'AbortError')
      ) {
        return false
      }
      // eslint-disable-next-line no-console
      console.error(e)
      if (!isCancelled()) addErrorToast('スクリーン共有に失敗しました')
      return false
    }
    if (isCancelled()) {
      localTracks.forEach(t => t.stop())
      return false
    }
    const acquired = localTracks
    return await target.runVideoOperation(() =>
      publishScreenShare(target, acquired, isCancelled)
    )
  } finally {
    finish()
  }
}

const unpublishVideo = async (
  target: CallSession,
  localpublication: LocalTrackPublication
) => {
  const track = localpublication.track && toRaw(localpublication.track)
  if (!track) return
  const { localParticipant } = target.room
  const videoSid = localpublication.trackSid
  const tracks = target.stopVideoTrack(track)
  await withdrawTracks(
    localParticipant,
    tracks,
    localParticipant.attributes[videoSid] ? videoSid : undefined
  )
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

const stopVideoSources = (isScreenShare: boolean) =>
  runVideoStop(async target => {
    const publications = Array.from(
      target.room.localParticipant.trackPublications.values()
    ).filter(
      p =>
        p.kind === Track.Kind.Video &&
        isScreenShareSource(p.source) === isScreenShare
    )
    // 手元で全部止めてから取り下げる
    const withdrawals = publications.map(p => unpublishVideo(target, p))
    // 再接続で映像だけ公開し直せなかった共有は、残った音声の公開も取り下げる
    const held = target.stopUnpublishedVideo(
      isScreenShare ? 'screenShare' : 'camera'
    )
    if (held.length > 0) {
      withdrawals.push(withdrawTracks(target.room.localParticipant, held))
    }
    const failure = (await Promise.allSettled(withdrawals)).find(
      r => r.status === 'rejected'
    )
    if (failure) throw failure.reason
  })

/**
 * 発言権限がなくなったとき、開始中のものも含めて映像を止める。
 * サーバーがすでに取り下げていることもあるので、失敗は知らせない
 */
const releaseVideo = async (target: CallSession) => {
  target.cancelStarts('camera')
  target.cancelStarts('screenShare')
  const publications = Array.from(
    target.room.localParticipant.trackPublications.values()
  ).filter(p => p.kind === Track.Kind.Video)
  const warn = (e: unknown) => {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to stop the video', e)
  }
  // 手元で全部止めてから取り下げる
  const withdrawals = publications.map(p =>
    unpublishVideo(target, p).catch(warn)
  )
  // 再接続で映像だけ公開し直せなかった共有は、残った音声の公開も取り下げる
  const held = [
    ...target.stopUnpublishedVideo('camera'),
    ...target.stopUnpublishedVideo('screenShare')
  ]
  if (held.length > 0) {
    withdrawals.push(
      withdrawTracks(target.room.localParticipant, held).catch(warn)
    )
  }
  await Promise.all(withdrawals)
}

const stopCamera = () => {
  session.value?.cancelStarts('camera')
  return stopVideoSources(false)
}
const stopScreenShare = () => {
  session.value?.cancelStarts('screenShare')
  return stopVideoSources(true)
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
    screenShareTracks,
    speakerIdentities,
    isMicOn,
    canPublish,
    isWebinar,
    qallMitt
  }
}
