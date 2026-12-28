import type { LocalTrack } from 'livekit-client'
import { Track, TrackEvent, createLocalScreenTracks } from 'livekit-client'

import { isScreenPickerClosed } from '/@/lib/qall/screenPicker'
import { useToastStore } from '/@/store/ui/toast'

import type { CallSession } from './callSession'
import {
  isEnded,
  isPublished,
  publishVideoMedia,
  withdrawTracks
} from './localTracks'
import {
  clearScreenSharePair,
  getScreenSharePairs,
  sendScreenSharePair
} from './screenShareAttributes'

const { addErrorToast } = useToastStore()

/** 共有の映像ごとの、対応の送り直しの回数と、失敗したままだと知らせたか */
const resends = new WeakMap<LocalTrack, { attempt: number; isTold: boolean }>()

/**
 * 再接続で公開し直すとSIDが変わるので、画面共有の映像と音声がそろったら対応を送り直す
 */
export const resendScreenShareAttribute = async (
  target: CallSession,
  track: LocalTrack
) => {
  const pair = Array.from(target.screenShares).find(
    ([video, audio]) => video === track || audio === track
  )
  const [video, audio] = pair ?? []
  if (!video || !audio) return
  const resend = resends.get(video) ?? { attempt: 0, isTold: false }
  resends.set(video, resend)
  const attempt = ++resend.attempt
  const participant = target.room.localParticipant
  if (!isPublished(participant, video) || !isPublished(participant, audio)) {
    return
  }
  const videoSid = video.sid
  const audioSid = audio.sid
  if (!videoSid || !audioSid) return
  const pairs = getScreenSharePairs(participant)
  if (pairs.some(p => p.videoSid === videoSid && p.audioSid === audioSid)) {
    // 失敗と知らせた後に、遅れて届いていた
    resend.isTold = false
    return
  }
  const endedVideoSids = pairs
    .map(pair => pair.videoSid)
    .filter(sid => !participant.trackPublications.has(sid))
  try {
    await sendScreenSharePair(participant, videoSid, audioSid, endedVideoSids)
    resend.isTold = false
    if (target.isClosed) return
    if (target.screenShares.get(video) !== audio) {
      await clearScreenSharePair(participant, videoSid)
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to resend the screen share attribute', e)
    // 後からまた送り直しているか、共有や音声が終わっていれば、失敗しても困らない
    const isNeeded =
      attempt === resend.attempt && target.screenShares.get(video) === audio
    if (target.isClosed || !isNeeded || resend.isTold) return
    resend.isTold = true
    addErrorToast(
      '共有の音声が相手に届いていないかもしれません。共有し直してください'
    )
  }
}

const getVideoTrack = (tracks: LocalTrack[]) =>
  tracks.find(t => t.kind === Track.Kind.Video)

const publishScreenShare = async (
  target: CallSession,
  localTracks: LocalTrack[],
  isCancelled: () => boolean
) => {
  const { localParticipant } = target.room
  const publishedTracks: LocalTrack[] = []
  const videoTrack = getVideoTrack(localTracks)
  let audioTrack = localTracks.find(t => t.kind === Track.Kind.Audio)
  const shouldAbort = () =>
    isCancelled() ||
    (!!videoTrack?.sid &&
      !localParticipant.trackPublications.has(videoTrack.sid))
  const abort = async (pairedVideoSid?: string) => {
    localTracks.forEach(t => target.stopVideoTrack(t))
    await withdrawTracks(localParticipant, publishedTracks, pairedVideoSid)
    return false
  }
  // 時間切れで失敗しても、サーバーには届いていることがある
  let sentVideoSid: string | undefined
  /** 対応を送る間の再接続で、別のSIDで公開し直されたか。新しい対応はそのときに送っている */
  const isRepublished = () =>
    !!videoTrack &&
    !!sentVideoSid &&
    videoTrack.sid !== sentVideoSid &&
    localTracks.every(t => isPublished(localParticipant, t))

  try {
    for (const t of localTracks) {
      if (shouldAbort()) return await abort()
      await publishVideoMedia(localParticipant, t)
      publishedTracks.push(t)
    }
    if (shouldAbort()) return await abort()
    if (audioTrack && isEnded(audioTrack)) audioTrack = undefined
    // 停止が属性の反映を待たずに音声も止められるよう、公開できたら一組で持つ
    if (videoTrack) target.screenShares.set(videoTrack, audioTrack)

    const videoSid = videoTrack?.sid
    const audioSid = audioTrack?.sid
    if (audioTrack && audioSid && videoSid) {
      sentVideoSid = videoSid
      await sendScreenSharePair(localParticipant, videoSid, audioSid)
      if (shouldAbort()) return await abort(videoSid)
    }
    return true
  } catch (e) {
    if (!shouldAbort() && isRepublished()) return true
    await abort(videoTrack?.sid ?? sentVideoSid)
    throw e
  }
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
