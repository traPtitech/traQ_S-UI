import { toRaw } from 'vue'

import type {
  LocalParticipant,
  LocalTrack,
  LocalTrackPublication
} from 'livekit-client'
import { AudioPresets, Track } from 'livekit-client'

import { useToastStore } from '/@/store/ui/toast'

import type { CallSession, VideoKind } from './callSession'
import {
  clearScreenSharePair,
  hasScreenSharePair
} from './screenShareAttributes'

const { addErrorToast } = useToastStore()

export const isPublished = (participant: LocalParticipant, track: LocalTrack) =>
  Array.from(participant.trackPublications.values()).some(
    publication => publication.track === track
  )

export const withdrawTrack = (
  participant: LocalParticipant,
  track: LocalTrack
) =>
  participant.unpublishTrack(track, true).catch(e => {
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to withdraw a track', e)
  })

export const isEnded = (track: LocalTrack) =>
  track.mediaStreamTrack.readyState === 'ended'

/**
 * カメラか、画面共有の映像・音声を公開する。
 * 音声だけが終わっていれば、映像の共有は続けられるので、公開せずに済ませる
 */
export const publishVideoMedia = async (
  participant: LocalParticipant,
  track: LocalTrack
) => {
  const isVideo = track.kind === Track.Kind.Video
  const isEndedAudio = () => !isVideo && isEnded(track)
  if (isEndedAudio()) return
  try {
    await participant.publishTrack(
      track,
      isVideo
        ? { simulcast: true }
        : {
            audioPreset: AudioPresets.musicHighQualityStereo,
            dtx: false,
            red: false
          }
    )
  } catch (e) {
    if (!isEndedAudio()) throw e
    await withdrawTrack(participant, track)
  }
}

/** 取り下げを待ってから対応を消すが、返ってこなくてもこれだけ待ったら消す */
const WITHDRAWAL_WAIT_MS = 3000

/**
 * 手元で止めたトラックの公開を取り下げる。どれかが失敗しても残りを試してから投げる
 */
export const withdrawTracks = async (
  participant: LocalParticipant,
  tracks: LocalTrack[],
  /** 音声との対応も消す画面共有の、映像のSID */
  pairedVideoSid?: string
) => {
  const withdrawals = Promise.allSettled(
    tracks.map(t => participant.unpublishTrack(t, true))
  )
  let clearing: Promise<unknown> = Promise.resolve()
  if (pairedVideoSid) {
    // 先に消すと、相手には取り下げが届くまで共有の音声が別の参加者に見える
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      withdrawals,
      new Promise(resolve => {
        timer = setTimeout(resolve, WITHDRAWAL_WAIT_MS)
      })
    ])
    clearTimeout(timer)
    clearing = clearScreenSharePair(participant, pairedVideoSid)
  }
  const results = await Promise.allSettled([withdrawals, clearing])
  const failure = [
    ...(results[0].status === 'fulfilled' ? results[0].value : []),
    results[1]
  ].find(r => r.status === 'rejected')
  if (failure) throw failure.reason
}

/** 公開されていない映像と共有の音声を、同じトラックで公開し直す。できなければ止める */
export const republishVideo = async (
  target: CallSession,
  video: LocalTrack
) => {
  const { localParticipant } = target.room
  const isStillUsed = () =>
    !target.isClosed &&
    (target.cameras.has(video) || target.screenShares.has(video))
  // 公開されていない間に終わったことは、LiveKitから知らされない
  if (isEnded(video) && isStillUsed()) {
    await withdrawTracks(localParticipant, target.stopVideoTrack(video)).catch(
      e => {
        // eslint-disable-next-line no-console
        console.warn('[Qall] failed to withdraw the ended video', e)
      }
    )
    return
  }
  for (const track of [video, target.screenShares.get(video)]) {
    if (!isStillUsed()) return
    if (!track || isPublished(localParticipant, track)) continue
    try {
      await publishVideoMedia(localParticipant, track)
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

export const isScreenShareSource = (source: Track.Source) =>
  source === Track.Source.ScreenShare

const unpublishVideo = async (
  target: CallSession,
  publication: LocalTrackPublication
) => {
  const track = publication.track && toRaw(publication.track)
  if (!track) return
  const { localParticipant } = target.room
  const videoSid = publication.trackSid
  await withdrawTracks(
    localParticipant,
    target.stopVideoTrack(track),
    hasScreenSharePair(localParticipant, videoSid) ? videoSid : undefined
  )
}

/** カメラか画面共有を、手元で全部止めてから取り下げる */
export const stopVideos = async (target: CallSession, kind: VideoKind) => {
  const { localParticipant } = target.room
  const withdrawals = Array.from(localParticipant.trackPublications.values())
    .filter(
      p =>
        p.kind === Track.Kind.Video &&
        isScreenShareSource(p.source) === (kind === 'screenShare')
    )
    .map(p => unpublishVideo(target, p))
  // 再接続で映像だけ公開し直せなかった共有は、残った音声の公開も取り下げる
  const held = target.stopUnpublishedVideo(kind)
  if (held.length > 0) withdrawals.push(withdrawTracks(localParticipant, held))
  const failure = (await Promise.allSettled(withdrawals)).find(
    r => r.status === 'rejected'
  )
  if (failure) throw failure.reason
}
