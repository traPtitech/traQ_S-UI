import type { LocalTrack } from 'livekit-client'
import {
  ConnectionState,
  Track,
  TrackEvent,
  createLocalScreenTracks
} from 'livekit-client'

import { isScreenPickerClosed } from '/@/lib/qall/screenPicker'
import { useToastStore } from '/@/store/ui/toast'

import type { CallSession } from './callSession'
import {
  isEnded,
  isPublished,
  publishVideoMedia,
  republishVideo,
  warnWithdrawal,
  watchAudioEnd,
  withdrawTracks
} from './localTracks'
import {
  clearScreenSharePair,
  getScreenSharePairs,
  hasScreenSharePair,
  sendScreenSharePair
} from './screenShareAttributes'

const { addErrorToast } = useToastStore()

/** 共有の映像ごとの、対応を送った回数と、失敗したままだと知らせたか */
const sends = new WeakMap<LocalTrack, { attempt: number; isTold: boolean }>()

/**
 * 画面共有の映像と音声がそろったら、対応を送る。
 * 再接続で公開し直すとSIDが変わるので、そのたびに呼ぶ
 */
export const sendScreenShareAttribute = async (
  target: CallSession,
  track: LocalTrack
) => {
  const pair = Array.from(target.screenShares).find(
    ([video, audio]) => video === track || audio === track
  )
  const [video, audio] = pair ?? []
  if (!video || !audio) return
  const send = sends.get(video) ?? { attempt: 0, isTold: false }
  sends.set(video, send)
  const attempt = ++send.attempt
  const participant = target.room.localParticipant
  if (!isPublished(participant, video) || !isPublished(participant, audio)) {
    return
  }
  const videoSid = video.sid
  const audioSid = audio.sid
  if (!videoSid || !audioSid) return
  // 失敗しても、遅れて届いていることがある
  const isDelivered = () =>
    getScreenSharePairs(participant).some(
      pair => pair.videoSid === videoSid && pair.audioSid === audioSid
    )
  if (isDelivered()) {
    send.isTold = false
    return
  }
  const endedVideoSids = getScreenSharePairs(participant)
    .map(pair => pair.videoSid)
    .filter(sid => !participant.trackPublications.has(sid))
  const isNeeded = () =>
    target.screenShares.get(video) === audio && !isEnded(audio)
  try {
    await sendScreenSharePair(participant, videoSid, audioSid, endedVideoSids)
    send.isTold = false
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to send the screen share attribute', e)
    // 後からまた送るか、共有や音声が終わっていれば、失敗しても困らない。再接続したら送り直す
    const isLast =
      attempt === send.attempt &&
      target.room.state === ConnectionState.Connected
    if (
      !target.isClosed &&
      isLast &&
      isNeeded() &&
      !isDelivered() &&
      !send.isTold
    ) {
      send.isTold = true
      addErrorToast(
        '共有の音声が相手に届いていないかもしれません。共有し直してください'
      )
    }
  }
  // 時間切れで失敗しても、サーバーには届いていることがある
  if (!target.isClosed && !isNeeded()) {
    await clearScreenSharePair(participant, videoSid).catch(warnWithdrawal)
  }
}

const getVideoTrack = (tracks: LocalTrack[]) =>
  tracks.find(t => t.kind === Track.Kind.Video)

/** 映像が終わった共有の、音声も止めて取り下げる */
export const endScreenShare = (
  target: CallSession,
  video: LocalTrack,
  videoSid = video.sid
) => {
  if (!target.screenShares.has(video)) return
  const participant = target.room.localParticipant
  const isPaired = !!videoSid && hasScreenSharePair(participant, videoSid)
  void withdrawTracks(
    participant,
    target.stopVideoTrack(video),
    isPaired ? videoSid : undefined
  )
}

const publishScreenShare = async (
  target: CallSession,
  localTracks: LocalTrack[],
  isCancelled: () => boolean
) => {
  const { localParticipant } = target.room
  const publishedTracks: LocalTrack[] = []
  const videoTrack = getVideoTrack(localTracks)
  const shouldAbort = () =>
    isCancelled() || (!!videoTrack && isEnded(videoTrack))
  const abort = async () => {
    localTracks.forEach(t => target.stopVideoTrack(t))
    await withdrawTracks(localParticipant, publishedTracks)
    return false
  }

  try {
    for (const t of localTracks) {
      if (shouldAbort()) return await abort()
      await publishVideoMedia(target.room, t)
      publishedTracks.push(t)
    }
    if (shouldAbort()) return await abort()
  } catch (e) {
    await abort()
    throw e
  }
  if (videoTrack) {
    const audioTrack = localTracks.find(t => t.kind === Track.Kind.Audio)
    target.screenShares.set(videoTrack, audioTrack)
    // 再接続で公開が外れている間に終わると、LiveKitは公開が外れたことを知らせない
    videoTrack.once(TrackEvent.Ended, () => endScreenShare(target, videoTrack))
    // 音声の公開を待つ間の再接続で、映像の公開が外れたままになることがある
    await republishVideo(target, videoTrack)
    if (!target.screenShares.has(videoTrack)) return false
    void sendScreenShareAttribute(target, videoTrack)
  }
  return true
}

/** @returns 画面共有を始められたか */
export const startScreenShare = async (
  target: CallSession
): Promise<boolean> => {
  let localTracks: LocalTrack[] = []
  const stop = () => localTracks.forEach(t => t.stop())
  const { isCancelled, finish } = target.start('screenShare', stop)
  // ほかの映像の公開を待つ間にブラウザから共有を止められたら、開始をやめる
  const cancel = () => {
    if (!isCancelled()) target.cancelStarts('screenShare')
  }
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
      if (isScreenPickerClosed(e)) return false
      throw e
    }
    if (isCancelled()) {
      stop()
      return false
    }
    localTracks.forEach(watchAudioEnd)
    getVideoTrack(localTracks)?.once(TrackEvent.Ended, cancel)
    return await target.runVideoOperation(() =>
      publishScreenShare(target, localTracks, isCancelled)
    )
  } catch (e) {
    // 取り消しで止めたトラックの公開が失敗しても知らせない
    if (isCancelled()) return false
    // eslint-disable-next-line no-console
    console.error(e)
    addErrorToast('スクリーン共有に失敗しました')
    return false
  } finally {
    getVideoTrack(localTracks)?.off(TrackEvent.Ended, cancel)
    finish()
  }
}
