import type { LocalTrack } from 'livekit-client'
import { Track, createLocalScreenTracks } from 'livekit-client'

import { isScreenPickerClosed } from '/@/lib/qall/screenPicker'
import { useToastStore } from '/@/store/ui/toast'

import type { CallSession } from './callSession'
import { isPublished, publishVideoMedia, withdrawTracks } from './localTracks'

const { addErrorToast } = useToastStore()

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
  const participant = target.room.localParticipant
  if (!isPublished(participant, video) || !isPublished(participant, audio)) {
    return
  }
  const videoSid = video.sid
  const audioSid = audio.sid
  if (!videoSid || !audioSid) return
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

const publishScreenShare = async (
  target: CallSession,
  localTracks: LocalTrack[],
  isCancelled: () => boolean
) => {
  const { localParticipant } = target.room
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
      await publishVideoMedia(localParticipant, t)
      publishedTracks.push(t)
    }
    if (shouldAbort()) return await abort()
    // 停止が属性の反映を待たずに音声も止められるよう、公開できたら一組で持つ
    if (videoTrack) target.screenShares.set(videoTrack, audioTrack)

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
    finish()
  }
}
