import { type Ref, computed, ref, shallowRef } from 'vue'

import {
  RnnoiseWorkletNode,
  SpeexWorkletNode,
  loadRnnoise as loadRnnoiseLib,
  loadSpeex as loadSpeexLib
} from '@sapphi-red/web-noise-suppressor'
import rnnoiseWasmPath from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'
import rnnoiseWorkletPath from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url'
import rnnoiseSimdWasmPath from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url'
import speexWasmPath from '@sapphi-red/web-noise-suppressor/speex.wasm?url'
import speexWorkletPath from '@sapphi-red/web-noise-suppressor/speexWorklet.js?url'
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
import AudioStreamMixer from '/@/lib/webrtc/AudioStreamMixer'
import ExtendedAudioContext from '/@/lib/webrtc/ExtendedAudioContext'
import { useRtcSettings } from '/@/store/app/rtcSettings'
import { useToastStore } from '/@/store/ui/toast'

let speexWasmBinary: ArrayBuffer | undefined
const loadSpeexWasmBinary = async () => {
  if (speexWasmBinary) return speexWasmBinary
  speexWasmBinary = await loadSpeexLib({ url: speexWasmPath })
  return speexWasmBinary
}

let rnnoiseWasmBinary: ArrayBuffer | undefined
const loadRnnoiseWasmBinary = async () => {
  if (rnnoiseWasmBinary) return rnnoiseWasmBinary
  rnnoiseWasmBinary = await loadRnnoiseLib({
    url: rnnoiseWasmPath,
    simdUrl: rnnoiseSimdWasmPath
  })
  return rnnoiseWasmBinary
}

type QallEventMap = {
  pushStamp: string
}
const { addErrorToast } = useToastStore()
const qallMitt = mitt<QallEventMap>()
const rtcSettings = useRtcSettings()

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
}

const room = shallowRef<Room>()
let unsubscribeRoom: (() => void) | undefined
let releaseMic: (() => Promise<void>) | undefined
const speakerIdentities = ref<{ identity: string; name?: string }[]>([])
const tracksMap: Ref<Map<string, TrackInfo>> = ref(new Map())
const screenShareTrackSidMap = ref<Map<string, string>>(new Map())
const mixer = ref<AudioStreamMixer>()
const audioTrackId = ref<string>()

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
      userName: participant.identity.slice(0, -37)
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
}

function handleLocalTrackPublished(
  publication: LocalTrackPublication,
  participant: LocalParticipant
) {
  // 公開処理中に停止したカメラを再表示しない。
  if (
    !publication.track ||
    publication.track.mediaStreamTrack.readyState === 'ended'
  ) {
    return
  }

  tracksMap.value.set(publication.trackSid, {
    isRemote: false,
    trackPublication: publication,
    userName: participant.identity.slice(0, -37)
  })
}

function handleActiveSpeakerChange(speakers: Participant[]) {
  // show UI indicators when participant is speaking
  speakerIdentities.value = speakers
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

function handleParticipantConnected(_participant: Participant) {
  mixer.value?.playFileSource('qall_joined')
}

function handleParticipantDisconnected(_participant: Participant) {
  mixer.value?.playFileSource('qall_left')
}

const subscribeToRoom = (currentRoom: Room) => {
  const listeners = [
    [RoomEvent.TrackSubscribed, handleTrackSubscribed],
    [RoomEvent.TrackUnsubscribed, handleTrackUnsubscribed],
    [RoomEvent.ActiveSpeakersChanged, handleActiveSpeakerChange],
    [
      RoomEvent.Disconnected,
      () => {
        if (room.value === currentRoom) cancelCameraAddition()
      }
    ],
    [RoomEvent.LocalTrackUnpublished, handleLocalTrackUnpublished],
    [RoomEvent.LocalTrackPublished, handleLocalTrackPublished],
    [RoomEvent.DataReceived, handleDataReceived],
    [
      RoomEvent.ParticipantAttributesChanged,
      handleParticipantAttributesChanged
    ],
    [RoomEvent.ParticipantConnected, handleParticipantConnected],
    [RoomEvent.ParticipantDisconnected, handleParticipantDisconnected]
  ] as const

  for (const [event, handler] of listeners) {
    currentRoom.on(event, handler)
  }

  return () => {
    for (const [event, handler] of listeners) {
      currentRoom.off(event, handler)
    }
  }
}

const joinRoom = async (roomName: string, isWebinar: boolean = false) => {
  const leaving = room.value && leaveRoom()
  const currentRoom = new Room({ dynacast: true, adaptiveStream: true })
  room.value = currentRoom

  try {
    if (leaving) await leaving
    if (room.value !== currentRoom) return false

    const endpoint = (await apis.getQallEndpoints()).data.endpoint
    if (room.value !== currentRoom) return false

    const token = (await apis.getLiveKitToken(roomName, isWebinar)).data.token
    if (room.value !== currentRoom) return false

    await currentRoom.prepareConnection(endpoint, token)
    if (room.value !== currentRoom) return false

    unsubscribeRoom = subscribeToRoom(currentRoom)
    await currentRoom.connect(endpoint, token)

    if (room.value !== currentRoom) {
      await currentRoom.disconnect()
      return false
    }

    if (currentRoom.localParticipant.permissions?.canPublish) {
      await addMicTrack(currentRoom)
      if (room.value !== currentRoom) return false
    }

    await currentRoom.localParticipant.setAttributes({})
    if (room.value !== currentRoom) return false

    currentRoom.remoteParticipants.forEach(participant => {
      Object.keys(participant.attributes).forEach(key => {
        screenShareTrackSidMap.value.set(key, participant.attributes[key] ?? '')
      })
    })

    const currentMixer = new AudioStreamMixer(
      new ExtendedAudioContext(),
      rtcSettings.masterVolume.value
    )

    try {
      await currentMixer.initializePromise
      if (room.value !== currentRoom) return false

      await currentMixer.playFileSource('qall_start')
      if (room.value !== currentRoom) return false

      mixer.value = currentMixer
    } finally {
      if (room.value !== currentRoom || !mixer.value) {
        await currentMixer.context.close()
      }
    }

    window.addEventListener('beforeunload', leaveRoom)
    return true
  } catch {
    if (room.value !== currentRoom) return false

    addErrorToast('Qallの接続に失敗しました')
    await leaveRoom()
    return false
  }
}

const screenShareTracks = computed(() =>
  Array.from(screenShareTrackSidMap.value.entries())
)

async function leaveRoom() {
  const currentRoom = room.value
  const currentMixer = mixer.value
  const releaseCurrentMic = releaseMic

  // 切断を待つ間に次の参加処理が始まっても、その状態を消さないようにする。
  cancelCameraAddition()
  unsubscribeRoom?.()
  unsubscribeRoom = undefined
  window.removeEventListener('beforeunload', leaveRoom)
  room.value = undefined
  mixer.value = undefined
  releaseMic = undefined
  audioTrackId.value = undefined
  speakerIdentities.value = []
  tracksMap.value.clear()
  screenShareTrackSidMap.value.clear()

  await Promise.all([currentRoom?.disconnect(), releaseCurrentMic?.()])

  if (currentMixer) {
    try {
      await currentMixer.playFileSource('qall_end')
    } finally {
      await currentMixer.context.close()
    }
  }
}

const addMicTrack = async (currentRoom: Room) => {
  const { noiseSuppression, audioInputDeviceId } = useRtcSettings()

  try {
    const context = new AudioContext()
    releaseMic = () => context.close()

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: {
          ideal: audioInputDeviceId.value
        },
        autoGainControl: true,
        noiseSuppression: true,
        echoCancellation: true
      }
    })

    if (room.value !== currentRoom) {
      stream.getTracks().forEach(track => track.stop())
      return
    }

    releaseMic = () => {
      stream.getTracks().forEach(track => track.stop())
      return context.close()
    }

    const source = context.createMediaStreamSource(stream)

    let lastNode: AudioNode = source

    if (noiseSuppression.value === 'rnnoise') {
      const [rnnoiseBinary] = await Promise.all([
        loadRnnoiseWasmBinary(),
        context.audioWorklet.addModule(rnnoiseWorkletPath)
      ])

      const rnnoiseNode = new RnnoiseWorkletNode(context, {
        wasmBinary: rnnoiseBinary,
        maxChannels: 2
      })
      source.connect(rnnoiseNode)
      lastNode = rnnoiseNode
    } else if (noiseSuppression.value === 'speex') {
      const [speexBinary] = await Promise.all([
        loadSpeexWasmBinary(),
        context.audioWorklet.addModule(speexWorkletPath)
      ])

      const speexNode = new SpeexWorkletNode(context, {
        wasmBinary: speexBinary,
        maxChannels: 2
      })
      source.connect(speexNode)
      lastNode = speexNode
    }

    if (room.value !== currentRoom) return

    const destination = context.createMediaStreamDestination()
    lastNode.connect(destination)

    const audioTrack = destination.stream.getAudioTracks()[0]
    if (!audioTrack) {
      throw new Error('Failed to get audio track')
    }

    audioTrackId.value = audioTrack.id
    const livekitAudioTrack = new LocalAudioTrack(audioTrack, undefined, false)
    livekitAudioTrack.source = Track.Source.Microphone

    // Publish the processed stream
    await currentRoom.localParticipant.publishTrack(livekitAudioTrack, {
      audioPreset: AudioPresets.speech,
      forceStereo: true,
      red: false,
      dtx: false
    })

    if (room.value !== currentRoom) {
      livekitAudioTrack.stop()
      return
    }

    isMicOn.value = true
  } catch (e) {
    if (room.value !== currentRoom) return

    // eslint-disable-next-line no-console
    console.error(e)

    const release = releaseMic
    releaseMic = undefined
    await release?.()

    if (room.value !== currentRoom) return
    addErrorToast('マイクの共有に失敗しました')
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

const cameraTracks = computed(() =>
  Array.from(tracksMap.value.values()).flatMap(info => {
    if (info.isRemote) return []

    const publication = info.trackPublication
    if (
      !publication?.track ||
      publication.kind !== Track.Kind.Video ||
      publication.source === Track.Source.ScreenShare
    ) {
      return []
    }

    return [publication.track]
  })
)

const isCameraOn = computed(() => cameraTracks.value.length > 0)

const pendingCamera = shallowRef<{
  room: Room
  controller: AbortController
}>()

const isAddingCamera = computed(
  () => !!pendingCamera.value && pendingCamera.value.room === room.value
)

const cancelCameraAddition = () => {
  const pending = pendingCamera.value
  pendingCamera.value = undefined
  pending?.controller.abort()
}

const stopCameraTracks = async () => {
  cancelCameraAddition()

  const participant = room.value?.localParticipant
  if (!participant) return

  await Promise.all(
    cameraTracks.value.map(track => participant.unpublishTrack(track, true))
  )
}

const addCameraTrack = async (
  videoInputDevice?: MediaDeviceInfo,
  backgroundType?: 'original' | 'blur' | 'file' | 'screen',
  backgroundFile?: File
) => {
  if (isAddingCamera.value) return

  const currentRoom = room.value
  if (!currentRoom) {
    addErrorToast('ルームが存在しません')
    return
  }

  const participant = currentRoom.localParticipant
  if (!participant.permissions?.canPublish) {
    addErrorToast('権限がありません')
    return
  }

  const controller = new AbortController()
  const { signal } = controller
  pendingCamera.value = { room: currentRoom, controller }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: videoInputDevice?.deviceId }
    })
    const track = stream.getVideoTracks()[0]

    // 権限要求はキャンセルできないため、後から取得した映像も解放する。
    if (signal.aborted) {
      track?.stop()
      return
    }

    if (!track) {
      addErrorToast('映像が取得できませんでした')
      return
    }

    const localTrack = new LocalVideoTrack(track)
    signal.addEventListener('abort', () => localTrack.stop(), { once: true })

    if (backgroundType && backgroundType !== 'original') {
      const { createBackgroundProcessor } =
        await import('/@/lib/webrtc/backgroundProcessor')

      if (signal.aborted) return

      await localTrack.setProcessor(
        createBackgroundProcessor(backgroundType, backgroundFile, signal)
      )

      if (signal.aborted) return
    }

    const publication = await participant.publishTrack(localTrack, {
      simulcast: true
    })

    if (signal.aborted) {
      await participant.unpublishTrack(localTrack, false)
      return
    }

    return publication
  } catch (e) {
    if (signal.aborted) return

    controller.abort()

    // eslint-disable-next-line no-console
    console.error(e)
    addErrorToast('カメラの共有に失敗しました')
  } finally {
    if (pendingCamera.value?.controller === controller) {
      pendingCamera.value = undefined
    }
  }
}

const addScreenShareTrack = async () => {
  try {
    if (!room.value) {
      addErrorToast('ルームが存在しません')
      return
    }
    if (!room.value?.localParticipant?.permissions?.canPublish) {
      addErrorToast('権限がありません')
      return
    }
    const localTracks = await createLocalScreenTracks({
      audio: {
        channelCount: 2,
        autoGainControl: false,
        noiseSuppression: false,
        echoCancellation: false,
        voiceIsolation: false
      }
    })

    await Promise.all(
      localTracks.map(async t => {
        if (t.kind === Track.Kind.Video) {
          await room.value?.localParticipant.publishTrack(t, {
            simulcast: true
          })
        } else {
          await room.value?.localParticipant.publishTrack(t, {
            audioPreset: AudioPresets.musicHighQualityStereo,
            dtx: false,
            red: false
          })
        }
      })
    )
    const videoSid = localTracks.find(t => t.kind === Track.Kind.Video)?.sid
    const audioSid = localTracks.find(t => t.kind === Track.Kind.Audio)?.sid
    if (audioSid && videoSid) {
      screenShareTrackSidMap.value.set(videoSid, audioSid)
      await room.value.localParticipant.setAttributes({
        ...room.value.localParticipant.attributes,
        [videoSid]: audioSid
      })
    }
  } catch {
    // TODO:シェアをキャンセルした時も失敗しましたメッセージがでるのはちょっと違和感があるかも
    addErrorToast('スクリーン共有に失敗しました')
    throw new Error('スクリーン共有に失敗しました')
  }
}

const removeVideoTrack = async (localpublication: LocalTrackPublication) => {
  if (localpublication.track) {
    const participant = room.value?.localParticipant
    if (!participant) {
      addErrorToast('ルームが存在しません')
      return
    }

    const { [localpublication.trackSid]: audioSid, ...newAttributes } =
      participant.attributes

    await participant.unpublishTrack(localpublication.track, true)
    await participant.setAttributes(newAttributes)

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

    await participant.unpublishTrack(audioTrack.trackPublication.track, true)
  }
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
    stopCameraTracks,
    isCameraOn,
    isAddingCamera,
    removeVideoTrack,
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
