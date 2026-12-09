import { type Ref, computed, ref, shallowRef, toRaw, watch } from 'vue'

import { VirtualBackgroundProcessor } from '@shiguredo/virtual-background'
import type {
  LocalParticipant,
  LocalTrack,
  LocalTrackPublication,
  Participant,
  RemoteParticipant,
  RemoteTrack,
  RemoteTrackPublication
} from 'livekit-client'
import {
  AudioPresets,
  LocalAudioTrack,
  LocalVideoTrack,
  Room,
  RoomEvent,
  Track,
  createLocalScreenTracks
} from 'livekit-client'
import mitt from 'mitt'

import apis from '/@/lib/apis'
import { checkAudioWorkletSupport } from '/@/lib/dom/browser'
import { setAudioContextSinkId } from '/@/lib/qall/audio'
import { isSoundboardIdentity, userIdFromIdentity } from '/@/lib/qall/identity'
import { configureLiveKitLogger } from '/@/lib/qall/livekitLogger'
import AudioStreamMixer from '/@/lib/webrtc/AudioStreamMixer'
import ExtendedAudioContext from '/@/lib/webrtc/ExtendedAudioContext'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useToastStore } from '/@/store/ui/toast'

const virtualBackgroundAssetsPath =
  'https://cdn.jsdelivr.net/npm/@shiguredo/virtual-background@latest/dist'
type QallEventMap = {
  pushStamp: string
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
  userName: string
  identity: string
}

type CameraProcessor = {
  processor: VirtualBackgroundProcessor
  track: MediaStreamVideoTrack
  backgroundImageSrc?: MediaStream
}

const room = shallowRef<Room>()
const audioContext = ref<AudioContext>()
const speakerIdentities = ref<{ identity: string; name?: string }[]>([])
const tracksMap: Ref<Map<string, TrackInfo>> = ref(new Map())
const cameraProcessorMap: Ref<Map<string, CameraProcessor>> = ref(new Map())
const screenShareTrackSidMap = ref<Map<string, string>>(new Map())
const mixer = ref<AudioStreamMixer>()
const mixerAudioContext = ref<ExtendedAudioContext>()
const audioTrackId = ref<string>()
const participantIdentities = ref<string[]>([])
let microphoneStream: MediaStream | undefined

const updateParticipantIdentities = () => {
  const current = room.value
  participantIdentities.value = current
    ? [
        current.localParticipant.identity,
        ...Array.from(current.remoteParticipants.keys())
      ].filter(identity => identity !== '' && !isSoundboardIdentity(identity))
    : []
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
      userName: userIdFromIdentity(participant.identity),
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
  screenShareTrackSidMap.value.delete(publication.trackSid)
}

function handleLocalTrackUnpublished(
  publication: LocalTrackPublication,
  _participant: LocalParticipant
) {
  // when local tracks are ended, update UI to remove them from rendering
  tracksMap.value.delete(publication.trackSid)
  screenShareTrackSidMap.value.delete(publication.trackSid)
  screenShareAudioTracks.delete(publication.trackSid)
  stopCameraProcessor(publication.trackSid)
}

function handleLocalTrackPublished(
  publication: LocalTrackPublication,
  participant: LocalParticipant
) {
  // when local tracks are ended, update UI to remove them from rendering
  if (!publication.track) return
  tracksMap.value.set(publication.trackSid, {
    isRemote: false,
    trackPublication: publication,
    userName: userIdFromIdentity(participant.identity),
    identity: participant.identity
  })
}

function handleActiveSpeakerChange(speakers: Participant[]) {
  // show UI indicators when participant is speaking
  speakerIdentities.value = speakers
}

function handleDisconnect() {
  releaseLocalMedia()
}

function handleDataReceived(payload: Uint8Array<ArrayBufferLike>) {
  const data = JSON.parse(decoder.decode(payload))
  if (!data.type || !data.message) return
  if (data.type === 'stamp') {
    qallMitt.emit('pushStamp', data.message)
  }
}

const setScreenShareAudio = (videoSid: string, audioSid: string) => {
  if (audioSid === '') {
    screenShareTrackSidMap.value.delete(videoSid)
  } else {
    screenShareTrackSidMap.value.set(videoSid, audioSid)
  }
}

function handleParticipantAttributesChanged(
  changed: Record<string, string>,
  _participant: Participant
) {
  Object.entries(changed).forEach(([videoSid, audioSid]) =>
    setScreenShareAudio(videoSid, audioSid)
  )
}

function handleParticipantConnected(participant: Participant) {
  updateParticipantIdentities()
  if (isSoundboardIdentity(participant.identity)) return
  mixer.value?.playFileSource('qall_joined')
}

function handleParticipantDisconnected(participant: Participant) {
  updateParticipantIdentities()
  if (isSoundboardIdentity(participant.identity)) return
  mixer.value?.playFileSource('qall_left')
}

const joinRoom = async (roomName: string, isWebinar: boolean = false) => {
  notifiedMissingMicrophone = false
  notifiedSpeakerProblems.clear()
  try {
    const endpoint = (await apis.getQallEndpoints()).data.endpoint
    const token = (await apis.getLiveKitToken(roomName, isWebinar)).data.token

    // pre-warm connection, this can be called as early as your page is loaded
    //room.prepareConnection("https://livekit-test.trap.show:39357", token);
    room.value = new Room({ dynacast: true, adaptiveStream: true })
    await room.value.prepareConnection(endpoint, token)

    // set up event listeners
    room.value
      .on(RoomEvent.TrackSubscribed, handleTrackSubscribed)
      .on(RoomEvent.TrackUnsubscribed, handleTrackUnsubscribed)
      .on(RoomEvent.ActiveSpeakersChanged, handleActiveSpeakerChange)
      .on(RoomEvent.Disconnected, handleDisconnect)
      .on(RoomEvent.LocalTrackUnpublished, handleLocalTrackUnpublished)
      .on(RoomEvent.LocalTrackPublished, handleLocalTrackPublished)
      .on(RoomEvent.DataReceived, handleDataReceived)
      .on(
        RoomEvent.ParticipantAttributesChanged,
        handleParticipantAttributesChanged
      )
      .on(RoomEvent.ParticipantConnected, handleParticipantConnected)
      .on(RoomEvent.ParticipantDisconnected, handleParticipantDisconnected)

    // connect to room
    await room.value.connect(endpoint, token)
    updateParticipantIdentities()

    if (room.value.localParticipant?.permissions?.canPublish) {
      await addMicTrack()
    }

    await room.value.localParticipant.setAttributes({})
    room.value.remoteParticipants.forEach(participant => {
      Object.entries(participant.attributes).forEach(([videoSid, audioSid]) =>
        setScreenShareAudio(videoSid, audioSid)
      )
    })

    const mixerContext = new ExtendedAudioContext()
    mixerAudioContext.value = mixerContext
    void applyAudioOutputDevice(mixerContext)
    mixer.value = new AudioStreamMixer(
      mixerContext,
      rtcSettings.masterVolume.value
    )
    await mixer.value.initializePromise
    await mixer.value.playFileSource('qall_start')
  } catch (e) {
    await leaveRoom({ silent: true })
    throw e
  }

  window.addEventListener('beforeunload', handleBeforeUnload)
}

const handleBeforeUnload = () => {
  void leaveRoom()
}

watch(rtcSettings.masterVolume, v => {
  mixer.value?.setMasterVolume(v)
})
watch(rtcSettings.audioOutputDeviceId, () => {
  if (mixerAudioContext.value) {
    void applyAudioOutputDevice(mixerAudioContext.value)
  }
})
const screenShareTracks = computed(() =>
  Array.from(screenShareTrackSidMap.value.entries())
)

async function leaveRoom({ silent = false }: { silent?: boolean } = {}) {
  // Leave the room by calling 'disconnect' method over the Room object
  videoOperation = Promise.resolve()
  await room.value?.disconnect()
  releaseLocalMedia()
  if (!silent) {
    await mixer.value?.playFileSource('qall_end')
  }

  await audioContext?.value?.close()
  audioContext.value = undefined
  const closingMixerContext = mixerAudioContext.value
  mixerAudioContext.value = undefined
  if (closingMixerContext) {
    setTimeout(() => {
      closingMixerContext.close().catch(e => {
        // eslint-disable-next-line no-console
        console.warn('[Qall] failed to close the audio context', e)
      })
    }, 2000)
  }

  // Empty all variables
  room.value = undefined
  tracksMap.value.clear()
  screenShareTrackSidMap.value.clear()
  participantIdentities.value = []
  mixer.value = undefined
  window.removeEventListener('beforeunload', handleBeforeUnload)
}

const stopMicrophoneStream = () => {
  microphoneStream?.getTracks().forEach(track => track.stop())
  microphoneStream = undefined
}

const releaseLocalMedia = () => {
  stopMicrophoneStream()
  Array.from(cameraProcessorMap.value.keys()).forEach(stopCameraProcessor)
  screenShareAudioTracks.clear()
}

const notifiedSpeakerProblems = new Set<'fallback' | 'failed'>()

const notifySpeakerProblem = (problem: 'fallback' | 'failed') => {
  if (notifiedSpeakerProblems.has(problem)) return
  notifiedSpeakerProblems.add(problem)
  addInfoToast(
    problem === 'fallback'
      ? '設定されたスピーカーが使えないため、既定のスピーカーから再生します'
      : '設定されたスピーカーに切り替えられませんでした'
  )
}

const sinkOperations = new WeakMap<AudioContext, Promise<void>>()

const applyAudioOutputDevice = (context: AudioContext) => {
  const apply = async () => {
    const deviceId = rtcSettings.audioOutputDeviceId.value
    const result = await setAudioContextSinkId(context, deviceId)
    if (result !== 'failed' || deviceId === '') return
    if (rtcSettings.audioOutputDeviceId.value !== deviceId) return
    const fallback = await setAudioContextSinkId(context, '')
    if (rtcSettings.audioOutputDeviceId.value !== deviceId) return
    notifySpeakerProblem(fallback === 'applied' ? 'fallback' : 'failed')
  }
  const operation = (sinkOperations.get(context) ?? Promise.resolve()).then(
    apply
  )
  sinkOperations.set(context, operation)
  return operation
}

let notifiedMissingMicrophone = false

const getMicrophoneStream = async () => {
  const { audioInputDeviceId, noiseSuppression } = rtcSettings
  const constraints = (deviceId: string): MediaTrackConstraints => ({
    ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
    autoGainControl: true,
    echoCancellation: true,
    noiseSuppression: noiseSuppression.value === 'browser'
  })

  const deviceId = audioInputDeviceId.value
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: constraints(deviceId)
    })
  } catch (e) {
    const name = (e as { name?: unknown } | null)?.name
    const isDeviceMissing =
      name === 'OverconstrainedError' || name === 'NotFoundError'
    if (!deviceId || !isDeviceMissing) throw e
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: constraints('')
  })
  if (!notifiedMissingMicrophone) {
    notifiedMissingMicrophone = true
    addInfoToast('設定されたマイクが見つからないため、既定のマイクを使用します')
  }
  return stream
}

const addMicTrack = async () => {
  let stream: MediaStream | undefined

  const { noiseSuppression, noiseGateThreshold } = rtcSettings
  try {
    if (!room.value?.localParticipant?.permissions?.canPublish) {
      throw new Error('権限がありません')
    }

    if (!audioContext.value) {
      audioContext.value = new AudioContext()
    }

    stream = await getMicrophoneStream()
    const source = audioContext.value.createMediaStreamSource(stream)

    let lastNode: AudioNode = source

    const usesSuppressor =
      noiseSuppression.value === 'rnnoise' || noiseSuppression.value === 'speex'
    const usesNoiseGate = noiseGateThreshold.value > -100
    if (checkAudioWorkletSupport() && (usesSuppressor || usesNoiseGate)) {
      const { createRnnoiseNode, createSpeexNode, createNoiseGateNode } =
        await import('/@/lib/webrtc/noiseSuppressorNodes')

      if (usesSuppressor) {
        const suppressorNode =
          noiseSuppression.value === 'rnnoise'
            ? await createRnnoiseNode(audioContext.value)
            : await createSpeexNode(audioContext.value)
        lastNode.connect(suppressorNode)
        lastNode = suppressorNode
      }

      if (usesNoiseGate) {
        const noiseGateNode = await createNoiseGateNode(
          audioContext.value,
          noiseGateThreshold.value
        )
        lastNode.connect(noiseGateNode)
        lastNode = noiseGateNode
      }
    }

    const destination = audioContext.value.createMediaStreamDestination()
    lastNode.connect(destination)

    const audioTrack = destination.stream.getAudioTracks()[0]
    if (!audioTrack) {
      throw new Error('Failed to get audio track')
    }

    audioTrackId.value = audioTrack.id
    const livekitAudioTrack = new LocalAudioTrack(audioTrack, undefined, false)
    livekitAudioTrack.source = Track.Source.Microphone

    // Publish the processed stream
    await room.value.localParticipant.publishTrack(livekitAudioTrack, {
      audioPreset: AudioPresets.speech,
      forceStereo: true,
      red: false,
      dtx: false
    })
    stopMicrophoneStream()
    microphoneStream = stream
    isMicOn.value = true
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e)
    // Cleanup
    stream?.getTracks().forEach(track => track.stop())
    if (audioContext.value) {
      await audioContext.value.close()
      audioContext.value = undefined
    }
    if (e instanceof DOMException && e.name === 'NotAllowedError') {
      addErrorToast(
        'マイクの使用が許可されていません。ブラウザの設定を確認してください'
      )
    } else {
      addErrorToast('マイクの共有に失敗しました')
    }
  }
}
const removeMicTrack = async () => {
  try {
    if (!room.value) {
      addErrorToast('ルームが存在しません')
      return
    }
    for (const [_trackSid, trackInfo] of tracksMap.value) {
      if (trackInfo.isRemote) continue
      if (trackInfo.trackPublication?.track?.id === audioTrackId.value) {
        await trackInfo.trackPublication?.track?.mute()
      }
    }
    // await room.value.localParticipant.setMicrophoneEnabled(false)
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e)
    addErrorToast('マイクのミュートに失敗しました')
  }
}

const toggleMicTrack = async () => {
  if (!room.value) {
    addErrorToast('ルームが存在しません')
    return
  }
  if (isMicOn.value) {
    await removeMicTrack()
  } else {
    if (!room.value) {
      addErrorToast('ルームが存在しません')
      return
    }
    for (const [_trackSid, trackInfo] of tracksMap.value) {
      if (trackInfo.isRemote) continue
      if (trackInfo.trackPublication?.track?.id === audioTrackId.value) {
        await trackInfo.trackPublication?.track?.unmute()
      }
    }
  }
}

let videoOperation: Promise<unknown> = Promise.resolve()

const runVideoOperation = <T>(operation: () => Promise<T>): Promise<T> => {
  const result = videoOperation.then(operation)
  videoOperation = result.catch(() => undefined)
  return result
}

const isCameraStarting = ref(false)
const isScreenShareStarting = ref(false)
const videoStartGenerations = { camera: 0, screenShare: 0 }

const isScreenShareSource = (source: Track.Source) =>
  source === Track.Source.ScreenShare

const localVideoPublications = computed(() =>
  Array.from(tracksMap.value.values()).flatMap(trackInfo =>
    !trackInfo.isRemote && trackInfo.trackPublication?.kind === Track.Kind.Video
      ? [trackInfo.trackPublication]
      : []
  )
)
const isCameraOn = computed(() =>
  localVideoPublications.value.some(p => !isScreenShareSource(p.source))
)
const isScreenSharing = computed(() =>
  localVideoPublications.value.some(p => isScreenShareSource(p.source))
)

const withdrawTrack = (participant: LocalParticipant, track: LocalTrack) =>
  participant.unpublishTrack(track, true).catch(e => {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to withdraw a track', e)
  })

const roomForVideo = () => {
  if (!room.value) {
    addErrorToast('ルームが存在しません')
    return undefined
  }
  if (!room.value.localParticipant?.permissions?.canPublish) {
    addErrorToast('権限がありません')
    return undefined
  }
  return room.value
}

type CameraMedia = {
  track: MediaStreamVideoTrack
  processor: VirtualBackgroundProcessor
  backgroundImageSrc?: MediaStream
  localTrack: LocalVideoTrack
}

const stopCameraMedia = ({
  track,
  processor,
  backgroundImageSrc,
  localTrack
}: Partial<CameraMedia>) => {
  processor?.stopProcessing()
  track?.stop()
  backgroundImageSrc?.getTracks().forEach(t => t.stop())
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

const acquireCamera = async (
  videoInputDevice: MediaDeviceInfo | undefined,
  backgroundType: 'original' | 'blur' | 'file' | 'screen' | undefined,
  backgroundFile: File | undefined
): Promise<CameraMedia | undefined> => {
  const media: Partial<CameraMedia> = {}
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: videoInputDevice?.deviceId }
    })
    const track = stream.getVideoTracks()[0]
    if (!track) {
      addErrorToast('映像が取得できませんでした')
      return undefined
    }
    media.track = track
    const processor = new VirtualBackgroundProcessor(
      virtualBackgroundAssetsPath
    )
    media.processor = processor
    let backgroundImageSrc: MediaStream | undefined
    let options = {}

    if (backgroundType === 'blur') {
      options = {
        blurRadius: 10
      }
    } else if (backgroundType === 'file' && backgroundFile) {
      const blob = new Blob([backgroundFile], { type: backgroundFile.type })

      if (backgroundFile.type.startsWith('image/')) {
        //画像のとき
        const imageBitmap = await createImageBitmap(blob)
        options = {
          backgroundImage: imageBitmap
        }
      } else if (backgroundFile.type.startsWith('video/')) {
        //動画のとき
        const video = document.createElement('video')
        video.src = URL.createObjectURL(blob)
        video.muted = true
        video.loop = true
        const videoElement = await waitForVideo(video)
        const canvas = drawVideoToCanvas(videoElement)
        options = {
          backgroundImage: canvas
        }
      }
    } else if (backgroundType === 'screen') {
      backgroundImageSrc = await navigator.mediaDevices.getDisplayMedia({
        video: true
      })
      media.backgroundImageSrc = backgroundImageSrc
      const video = document.createElement('video')
      video.srcObject = backgroundImageSrc
      video.autoplay = true
      video.muted = true
      const videoElement = await waitForVideo(video)

      const canvas = drawVideoToCanvas(videoElement)
      options = {
        backgroundImage: canvas
      }
    }
    const processedTrack = await processor.startProcessing(track, options)
    const localTrack = new LocalVideoTrack(processedTrack)
    localTrack.source = Track.Source.Camera
    return { track, processor, backgroundImageSrc, localTrack }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e)
    stopCameraMedia(media)
    addErrorToast('カメラの共有に失敗しました')
    return undefined
  }
}

const publishCamera = async (
  targetRoom: Room,
  media: CameraMedia,
  isCancelled: () => boolean
) => {
  if (room.value !== targetRoom || isCancelled()) {
    stopCameraMedia(media)
    return false
  }
  const { localParticipant } = targetRoom
  try {
    await localParticipant.publishTrack(media.localTrack, { simulcast: true })
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e)
    await withdrawTrack(localParticipant, media.localTrack)
    stopCameraMedia(media)
    if (room.value === targetRoom) {
      addErrorToast('カメラの共有に失敗しました')
    }
    return false
  }
  if (room.value !== targetRoom || isCancelled() || !media.localTrack.sid) {
    await withdrawTrack(localParticipant, media.localTrack)
    stopCameraMedia(media)
    return false
  }
  cameraProcessorMap.value.set(media.localTrack.sid, {
    processor: media.processor,
    track: media.track,
    backgroundImageSrc: media.backgroundImageSrc
  })
  return true
}

const addCameraTrack = async (
  videoInputDevice?: MediaDeviceInfo,
  backgroundType?: 'original' | 'blur' | 'file' | 'screen',
  backgroundFile?: File
): Promise<boolean> => {
  if (isCameraStarting.value) return false
  const targetRoom = roomForVideo()
  if (!targetRoom) return false
  isCameraStarting.value = true
  const generation = videoStartGenerations.camera
  const isCancelled = () => generation !== videoStartGenerations.camera
  try {
    const media = await acquireCamera(
      videoInputDevice,
      backgroundType,
      backgroundFile
    )
    if (!media) return false
    return await runVideoOperation(() =>
      publishCamera(targetRoom, media, isCancelled)
    )
  } finally {
    isCameraStarting.value = false
  }
}

const drawVideoToCanvas = (video: HTMLVideoElement) => {
  const canvas = new OffscreenCanvas(video.videoWidth, video.videoHeight)
  const canvasCtx = canvas.getContext('2d', {
    desynchronized: true
  })
  if (!canvasCtx) return
  const updateCanvas = () => {
    canvasCtx.drawImage(video, 0, 0)
    requestAnimationFrame(updateCanvas)
  }
  updateCanvas()
  return canvas
}

const screenShareAudioTracks = new Map<string, LocalTrack>()

const publishScreenShare = async (
  targetRoom: Room,
  localTracks: LocalTrack[],
  isCancelled: () => boolean
) => {
  const { localParticipant } = targetRoom
  const publishedTracks: LocalTrack[] = []
  const videoTrack = localTracks.find(t => t.kind === Track.Kind.Video)
  const audioTrack = localTracks.find(t => t.kind === Track.Kind.Audio)
  const shouldAbort = () =>
    room.value !== targetRoom ||
    isCancelled() ||
    (!!videoTrack?.sid &&
      !localParticipant.trackPublications.has(videoTrack.sid))
  const abort = async () => {
    if (videoTrack?.sid) screenShareAudioTracks.delete(videoTrack.sid)
    for (const t of publishedTracks) {
      await withdrawTrack(localParticipant, t)
    }
    localTracks.forEach(t => t.stop())
    return false
  }

  try {
    for (const t of localTracks) {
      if (shouldAbort()) return await abort()
      if (t.kind === Track.Kind.Video) {
        await localParticipant.publishTrack(t, { simulcast: true })
      } else {
        await localParticipant.publishTrack(t, {
          audioPreset: AudioPresets.musicHighQualityStereo,
          dtx: false,
          red: false
        })
      }
      publishedTracks.push(t)
    }
    if (shouldAbort()) return await abort()

    const videoSid = videoTrack?.sid
    const audioSid = audioTrack?.sid
    if (audioTrack && audioSid && videoSid) {
      screenShareAudioTracks.set(videoSid, audioTrack)
      await localParticipant.setAttributes({ [videoSid]: audioSid })
      if (shouldAbort()) {
        await abort()
        await localParticipant
          .setAttributes({ [videoSid]: '' })
          .catch(() => undefined)
        return false
      }
      screenShareTrackSidMap.value.set(videoSid, audioSid)
    }
    return true
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e)
    await abort()
    if (room.value === targetRoom) {
      addErrorToast('スクリーン共有に失敗しました')
    }
    return false
  }
}

const addScreenShareTrack = async (): Promise<boolean> => {
  if (isScreenShareStarting.value) return false
  const targetRoom = roomForVideo()
  if (!targetRoom) return false
  isScreenShareStarting.value = true
  const generation = videoStartGenerations.screenShare
  const isCancelled = () => generation !== videoStartGenerations.screenShare
  try {
    let localTracks: LocalTrack[]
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
      addErrorToast('スクリーン共有に失敗しました')
      return false
    }
    return await runVideoOperation(() =>
      publishScreenShare(targetRoom, localTracks, isCancelled)
    )
  } finally {
    isScreenShareStarting.value = false
  }
}

const stopCameraProcessor = (trackSid: string) => {
  const cameraProcessor = cameraProcessorMap.value.get(trackSid)
  if (!cameraProcessor) return
  cameraProcessor.processor.stopProcessing()
  cameraProcessor.track.stop()
  cameraProcessor.backgroundImageSrc?.getTracks().forEach(track => track.stop())
  cameraProcessorMap.value.delete(trackSid)
}

const unpublishVideo = async (
  targetRoom: Room,
  localpublication: LocalTrackPublication
) => {
  const track = localpublication.track && toRaw(localpublication.track)
  if (!track) return
  const { localParticipant } = targetRoom
  const videoSid = localpublication.trackSid
  stopCameraProcessor(videoSid)

  const audioSid = localParticipant.attributes[videoSid]
  const audioInfo = audioSid ? tracksMap.value.get(audioSid) : undefined
  const audioTrack =
    (audioInfo && !audioInfo.isRemote
      ? audioInfo.trackPublication?.track
      : undefined) ?? screenShareAudioTracks.get(videoSid)
  screenShareAudioTracks.delete(videoSid)
  await localParticipant.unpublishTrack(track, true)
  if (audioTrack) {
    await localParticipant.unpublishTrack(toRaw(audioTrack), true)
  }
  if (audioSid) {
    await localParticipant.setAttributes({ [videoSid]: '' })
  }
}

const runVideoStop = async (stop: (targetRoom: Room) => Promise<void>) => {
  const targetRoom = room.value
  if (!targetRoom) return
  try {
    await stop(targetRoom)
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e)
    addErrorToast('映像の停止に失敗しました')
  }
}

const removeVideoTrack = (localpublication: LocalTrackPublication) =>
  runVideoStop(targetRoom => unpublishVideo(targetRoom, localpublication))

const stopVideoSources = (isScreenShare: boolean) =>
  runVideoStop(async targetRoom => {
    const targets = localVideoPublications.value.filter(
      p => isScreenShareSource(p.source) === isScreenShare
    )
    for (const publication of targets) {
      await unpublishVideo(targetRoom, publication)
    }
  })

const stopCamera = () => {
  videoStartGenerations.camera++
  return stopVideoSources(false)
}
const stopScreenShare = () => {
  videoStartGenerations.screenShare++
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
const isMicOn = ref(false)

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
    isCameraStarting,
    isScreenShareStarting,
    participantIdentities,
    applyAudioOutputDevice,
    publishData,
    setTrackEnabled,
    setLocalTrackMute,
    toggleMicTrack,
    tracksMap,
    screenShareTrackSidMap,
    screenShareTracks,
    speakerIdentities,
    isMicOn,
    qallMitt
  }
}
