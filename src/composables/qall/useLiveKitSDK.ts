import { type Ref, computed, ref, shallowRef, watch } from 'vue'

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

const room = ref<Room>()
const audioContext = ref<AudioContext>()
const speakerIdentities = ref<{ identity: string; name?: string }[]>([])
const tracksMap: Ref<Map<string, TrackInfo>> = ref(new Map())
const cameraProcessorMap: Ref<Map<string, CameraProcessor>> = ref(new Map())
const screenShareTrackSidMap = ref<Map<string, string>>(new Map())
const mixer = ref<AudioStreamMixer>()
const mixerAudioContext = ref<ExtendedAudioContext>()
const microphoneStream = shallowRef<MediaStream>()
const canPublish = ref(false)
const isWebinar = ref(false)
const audioTrackId = ref<string>()
const participantIdentities = ref<string[]>([])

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
  stopCameraProcessor(publication.trackSid)
}

const stopCameraProcessor = (trackSid: string) => {
  const cameraProcessor = cameraProcessorMap.value.get(trackSid)
  if (!cameraProcessor) return
  cameraProcessor.processor.stopProcessing()
  cameraProcessor.track.stop()
  cameraProcessor.backgroundImageSrc?.getTracks().forEach(track => track.stop())
  cameraProcessorMap.value.delete(trackSid)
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

let permissionGeneration = 0

async function handleParticipantPermissionsChanged(
  _prevPermissions: unknown,
  participant: Participant
) {
  if (!room.value || participant !== room.value.localParticipant) return
  const newCanPublish = participant.permissions?.canPublish ?? false
  if (newCanPublish === canPublish.value) return
  canPublish.value = newCanPublish
  const generation = ++permissionGeneration
  const isCurrent = () =>
    generation === permissionGeneration && canPublish.value

  if (newCanPublish) {
    const published = await addMicTrack({ startMuted: true, isCurrent })
    if (published && isCurrent()) {
      addInfoToast('発言権限が付与されました。マイクをオンにすると話せます')
    }
  } else {
    stopMicrophone()
    isMicOn.value = false
    addInfoToast('発言権限がなくなりました')
  }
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
  //
}

function handleDataReceived(payload: Uint8Array<ArrayBufferLike>) {
  const data = JSON.parse(decoder.decode(payload))
  if (!data.type || !data.message) return
  if (data.type === 'stamp') {
    qallMitt.emit('pushStamp', data.message)
  }
}

function handleParticipantAttributesChanged(
  changed: Record<string, string>,
  _participant: Participant
) {
  Object.keys(changed).forEach(key =>
    screenShareTrackSidMap.value.set(key, changed[key] ?? '')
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

const joinRoom = async (roomName: string, asWebinar: boolean = false) => {
  notifiedMissingMicrophone = false
  notifiedMissingSpeaker = false
  try {
    const endpoint = (await apis.getQallEndpoints()).data.endpoint
    const token = (await apis.getLiveKitToken(roomName, asWebinar)).data.token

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
      .on(
        RoomEvent.ParticipantPermissionsChanged,
        handleParticipantPermissionsChanged
      )
      .on(RoomEvent.RoomMetadataChanged, handleRoomMetadataChanged)

    // connect to room
    await room.value.connect(endpoint, token)
    canPublish.value =
      room.value.localParticipant?.permissions?.canPublish ?? false
    isWebinar.value = parseIsWebinar(room.value.metadata)
    updateParticipantIdentities()

    if (room.value.localParticipant?.permissions?.canPublish) {
      const generation = permissionGeneration
      await addMicTrack({
        isCurrent: () => generation === permissionGeneration
      })
    }

    await room.value.localParticipant.setAttributes({})
    room.value.remoteParticipants.forEach(participant => {
      Object.keys(participant.attributes).forEach(key => {
        screenShareTrackSidMap.value.set(key, participant.attributes[key] ?? '')
      })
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
  await room.value?.disconnect()
  if (!silent) {
    await mixer.value?.playFileSource('qall_end')
  }

  stopMicrophone()
  canPublish.value = false
  isWebinar.value = false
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

let notifiedMissingSpeaker = false

const applyAudioOutputDevice = async (context: AudioContext) => {
  const deviceId = rtcSettings.audioOutputDeviceId.value
  const result = await setAudioContextSinkId(context, deviceId)
  if (result !== 'failed' || deviceId === '') return
  if (!notifiedMissingSpeaker) {
    notifiedMissingSpeaker = true
    addInfoToast(
      '設定されたスピーカーが使えないため、既定のスピーカーから再生します'
    )
  }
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

const stopMicrophone = () => {
  microphoneStream.value?.getTracks().forEach(track => track.stop())
  microphoneStream.value = undefined
  void audioContext.value?.close()
  audioContext.value = undefined
}

const addMicTrack = async ({
  startMuted = false,
  isCurrent = () => true
}: {
  startMuted?: boolean
  isCurrent?: () => boolean
} = {}): Promise<boolean> => {
  let stream: MediaStream | undefined
  let context: AudioContext | undefined
  const cleanUp = () => {
    stream?.getTracks().forEach(track => track.stop())
    void context?.close()
  }
  const canStillPublish = () =>
    isCurrent() &&
    !!room.value?.localParticipant?.permissions?.canPublish &&
    !room.value.localParticipant.getTrackPublication(Track.Source.Microphone)

  const { noiseSuppression, noiseGateThreshold } = rtcSettings
  try {
    if (!canStillPublish()) return false

    context = new AudioContext()
    stream = await getMicrophoneStream()
    if (!canStillPublish()) {
      cleanUp()
      return false
    }
    const source = context.createMediaStreamSource(stream)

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
            ? await createRnnoiseNode(context)
            : await createSpeexNode(context)
        lastNode.connect(suppressorNode)
        lastNode = suppressorNode
      }

      if (usesNoiseGate) {
        const noiseGateNode = await createNoiseGateNode(
          context,
          noiseGateThreshold.value
        )
        lastNode.connect(noiseGateNode)
        lastNode = noiseGateNode
      }
    }

    const destination = context.createMediaStreamDestination()
    lastNode.connect(destination)

    const audioTrack = destination.stream.getAudioTracks()[0]
    if (!audioTrack) {
      throw new Error('Failed to get audio track')
    }

    const livekitAudioTrack = new LocalAudioTrack(audioTrack, undefined, false)
    livekitAudioTrack.source = Track.Source.Microphone

    if (startMuted) {
      await livekitAudioTrack.mute()
    }
    if (!canStillPublish() || !room.value) {
      cleanUp()
      return false
    }
    const publishingRoom = room.value
    // Publish the processed stream
    await publishingRoom.localParticipant.publishTrack(livekitAudioTrack, {
      audioPreset: AudioPresets.speech,
      forceStereo: true,
      red: false,
      dtx: false
    })
    if (
      !isCurrent() ||
      room.value !== publishingRoom ||
      !publishingRoom.localParticipant.permissions?.canPublish
    ) {
      await publishingRoom.localParticipant
        .unpublishTrack(livekitAudioTrack, true)
        .catch(() => undefined)
      cleanUp()
      return false
    }

    stopMicrophone()
    audioContext.value = context
    microphoneStream.value = stream
    audioTrackId.value = audioTrack.id
    isMicOn.value = !startMuted
    return true
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e)
    cleanUp()
    if (!isCurrent()) return false
    if (e instanceof DOMException && e.name === 'NotAllowedError') {
      addErrorToast(
        'マイクの使用が許可されていません。ブラウザの設定を確認してください'
      )
    } else {
      addErrorToast('マイクの共有に失敗しました')
    }
    return false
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

const startingCameraCount = ref(0)
const startingScreenShareCount = ref(0)
const isCameraStarting = computed(() => startingCameraCount.value > 0)
const isScreenShareStarting = computed(() => startingScreenShareCount.value > 0)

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

const canPublishVideo = () => {
  if (!room.value) {
    addErrorToast('ルームが存在しません')
    return false
  }
  if (!room.value.localParticipant?.permissions?.canPublish) {
    addErrorToast('権限がありません')
    return false
  }
  return true
}

const startCamera = async (
  videoInputDevice?: MediaDeviceInfo,
  backgroundType?: 'original' | 'blur' | 'file' | 'screen',
  backgroundFile?: File
): Promise<boolean> => {
  if (!canPublishVideo() || !room.value) return false
  const localParticipant = room.value.localParticipant

  let track: MediaStreamVideoTrack | undefined
  let processor: VirtualBackgroundProcessor | undefined
  let backgroundImageSrc: MediaStream | undefined
  let localTrack: LocalVideoTrack | undefined
  const cleanUp = () => {
    processor?.stopProcessing()
    track?.stop()
    backgroundImageSrc?.getTracks().forEach(t => t.stop())
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: videoInputDevice?.deviceId }
    })
    track = stream.getVideoTracks()[0]
    if (!track) {
      addErrorToast('映像が取得できませんでした')
      return false
    }
    processor = new VirtualBackgroundProcessor(virtualBackgroundAssetsPath)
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
        const videoElement = await new Promise<HTMLVideoElement>(resolve => {
          const video = document.createElement('video')
          video.addEventListener('loadedmetadata', () => {
            video.play()
            resolve(video)
          })
          video.src = URL.createObjectURL(blob)
          video.muted = true
          video.loop = true
        })
        const canvas = drawVideoToCanvas(videoElement)
        options = {
          backgroundImage: canvas
        }
      }
    } else if (backgroundType === 'screen') {
      backgroundImageSrc = await navigator.mediaDevices.getDisplayMedia({
        video: true
      })
      const videoElement = await new Promise<HTMLVideoElement>(resolve => {
        const video = document.createElement('video')
        video.addEventListener('loadedmetadata', () => {
          video.play()
          resolve(video)
        })
        if (backgroundImageSrc) {
          video.srcObject = backgroundImageSrc
          video.autoplay = true
          video.muted = true
        }
      })

      const canvas = drawVideoToCanvas(videoElement)
      options = {
        backgroundImage: canvas
      }
    }
    const processedTrack = await processor.startProcessing(track, options)
    localTrack = new LocalVideoTrack(processedTrack)
    localTrack.source = Track.Source.Camera
    await localParticipant.publishTrack(localTrack, { simulcast: true })
    if (localTrack.sid) {
      cameraProcessorMap.value.set(localTrack.sid, {
        processor,
        track,
        backgroundImageSrc
      })
    }
    return true
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(e)
    if (localTrack) {
      await withdrawTrack(localParticipant, localTrack)
    }
    cleanUp()
    addErrorToast('カメラの共有に失敗しました')
    return false
  }
}

const addCameraTrack = async (
  videoInputDevice?: MediaDeviceInfo,
  backgroundType?: 'original' | 'blur' | 'file' | 'screen',
  backgroundFile?: File
): Promise<boolean> => {
  startingCameraCount.value++
  try {
    return await runVideoOperation(() =>
      startCamera(videoInputDevice, backgroundType, backgroundFile)
    )
  } finally {
    startingCameraCount.value--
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

const startScreenShare = async (): Promise<boolean> => {
  if (!canPublishVideo() || !room.value) return false
  const localParticipant = room.value.localParticipant

  let localTracks: LocalTrack[] = []
  const publishedTracks: LocalTrack[] = []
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

    for (const t of localTracks) {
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

    const videoSid = localTracks.find(t => t.kind === Track.Kind.Video)?.sid
    const audioSid = localTracks.find(t => t.kind === Track.Kind.Audio)?.sid
    if (audioSid && videoSid) {
      await localParticipant.setAttributes({
        ...localParticipant.attributes,
        [videoSid]: audioSid
      })
      screenShareTrackSidMap.value.set(videoSid, audioSid)
    }
    return true
  } catch (e) {
    for (const t of publishedTracks) {
      await withdrawTrack(localParticipant, t)
    }
    localTracks.forEach(t => t.stop())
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
}

const addScreenShareTrack = async (): Promise<boolean> => {
  startingScreenShareCount.value++
  try {
    return await runVideoOperation(startScreenShare)
  } finally {
    startingScreenShareCount.value--
  }
}

const unpublishVideo = async (localpublication: LocalTrackPublication) => {
  if (!localpublication.track) return
  if (!room.value) {
    addErrorToast('ルームが存在しません')
    return
  }
  stopCameraProcessor(localpublication.trackSid)

  const { [localpublication.trackSid]: audioSid, ...newAttributes } =
    room.value.localParticipant.attributes
  await room.value.localParticipant.unpublishTrack(localpublication.track, true)
  await room.value.localParticipant.setAttributes(newAttributes)
  if (!audioSid) {
    return
  }

  const audioTrack = tracksMap.value.get(audioSid)
  if (
    !audioTrack ||
    audioTrack.isRemote ||
    !audioTrack.trackPublication?.track
  ) {
    return
  }

  await room.value.localParticipant.unpublishTrack(
    audioTrack.trackPublication.track,
    true
  )
}

const removeVideoTrack = (localpublication: LocalTrackPublication) =>
  runVideoOperation(() => unpublishVideo(localpublication))

const stopVideoSources = (isScreenShare: boolean) =>
  runVideoOperation(async () => {
    const targets = localVideoPublications.value.filter(
      p => isScreenShareSource(p.source) === isScreenShare
    )
    for (const publication of targets) {
      await unpublishVideo(publication)
    }
  })

const stopCamera = () => stopVideoSources(false)
const stopScreenShare = () => stopVideoSources(true)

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
    canPublish,
    isWebinar,
    qallMitt
  }
}
