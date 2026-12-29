import type {
  LocalParticipant,
  LocalTrack,
  LocalTrackPublication,
  Room,
  TrackPublishOptions
} from 'livekit-client'
import {
  AudioPresets,
  ConnectionState,
  RoomEvent,
  Track,
  TrackEvent
} from 'livekit-client'

import { waitAtMost } from '/@/lib/basic/timer'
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

export const warnWithdrawal = (e: unknown) => {
  // eslint-disable-next-line no-console
  console.warn('[Qall] failed to withdraw a track', e)
}

export const withdrawTrack = (
  participant: LocalParticipant,
  track: LocalTrack
) => participant.unpublishTrack(track, true).catch(warnWithdrawal)

export const isEnded = (track: LocalTrack) =>
  track.mediaStreamTrack.readyState === 'ended'

/** 再接続の途中なら、つながり直すか切れるまで待つ */
const waitForReconnection = async (room: Room) => {
  if (
    room.state === ConnectionState.Connected ||
    room.state === ConnectionState.Disconnected
  ) {
    return
  }
  await new Promise<void>(resolve => {
    const finish = () => {
      room
        .off(RoomEvent.Reconnected, finish)
        .off(RoomEvent.Disconnected, finish)
      resolve()
    }
    room.on(RoomEvent.Reconnected, finish).on(RoomEvent.Disconnected, finish)
  })
}

/**
 * トラックを公開する。再接続が始まったときや、再接続でほかのトラックを公開し直せなかったときも
 * LiveKitは投げるので、止まっていなければ一度だけやり直す
 */
export const publishTrack = async (
  room: Room,
  track: LocalTrack,
  options: TrackPublishOptions
) => {
  const { localParticipant } = room
  try {
    await localParticipant.publishTrack(track, options)
  } catch (e) {
    // つながる前にやり直すと、LiveKitは前の接続で送っていたトラックを受け付けない
    if (!isEnded(track)) await waitForReconnection(room)
    // 待つ間に通話が終わったときも、トラックは止まっている
    if (isEnded(track)) throw e
    // eslint-disable-next-line no-console
    console.warn('[Qall] failed to publish a track, retrying', e)
    await localParticipant.publishTrack(track, options)
  }
}

/** 共有元の都合で終わった音声。つながらないまま待ったLiveKitが止めたものは含まない */
const endedAudio = new WeakSet<LocalTrack>()

/** 共有を始めるときに呼ぶ。音声だけが終わっても、映像の共有は続けられるようにする */
export const watchAudioEnd = (track: LocalTrack) => {
  if (track.kind !== Track.Kind.Audio) return
  if (isEnded(track)) endedAudio.add(track)
  else track.once(TrackEvent.Ended, () => endedAudio.add(track))
}

/**
 * カメラか、画面共有の映像・音声を公開する。
 * 音声だけが終わっていれば、映像の共有は続けられるので、公開せずに済ませる
 */
export const publishVideoMedia = async (room: Room, track: LocalTrack) => {
  const isVideo = track.kind === Track.Kind.Video
  if (endedAudio.has(track)) return
  if (!isVideo && isEnded(track)) throw new Error('The audio has been stopped')
  try {
    await publishTrack(
      room,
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
    if (!endedAudio.has(track)) throw e
    await withdrawTrack(room.localParticipant, track)
  }
}

/** 取り下げを待ってから対応を消すが、返ってこなくてもこれだけ待ったら消す */
const WITHDRAWAL_WAIT_MS = 3000

/**
 * 手元で止めたトラックの公開を取り下げる。
 * もう何も送っていないので、相手に伝えるのに失敗しても投げない
 */
export const withdrawTracks = async (
  participant: LocalParticipant,
  tracks: LocalTrack[],
  /** 音声との対応も消す画面共有の、映像のSID */
  pairedVideoSid?: string
) => {
  const withdrawals = Promise.all(
    tracks.map(t => withdrawTrack(participant, t))
  )
  if (pairedVideoSid) {
    // 先に消すと、相手には取り下げが届くまで共有の音声が別の参加者に見える
    await waitAtMost(withdrawals, WITHDRAWAL_WAIT_MS)
    await clearScreenSharePair(participant, pairedVideoSid).catch(
      warnWithdrawal
    )
  }
  await withdrawals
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
  const giveUp = async () => {
    addErrorToast('再接続で映像を共有できなかったため、共有を止めました')
    await withdrawTracks(localParticipant, target.stopVideoTrack(video))
  }
  // つながらない時間が長いと、公開し直そうとしたLiveKitがトラックを止めている
  if (isEnded(video) && isStillUsed()) {
    await giveUp()
    return
  }
  for (const track of [video, target.screenShares.get(video)]) {
    if (!isStillUsed()) return
    if (!track || isPublished(localParticipant, track)) continue
    try {
      await publishVideoMedia(target.room, track)
    } catch (e) {
      if (!isStillUsed()) return
      // eslint-disable-next-line no-console
      console.warn('[Qall] failed to republish the video', e)
      await giveUp()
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
  const track = publication.track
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
  await Promise.all(withdrawals)
}

/**
 * 発言権限がなくなったとき、開始中のものも含めて映像を止める。
 * サーバーがすでに取り下げていることもあるので、失敗は知らせない
 */
export const releaseVideo = async (target: CallSession) => {
  const kinds: VideoKind[] = ['camera', 'screenShare']
  kinds.forEach(kind => target.cancelStarts(kind))
  await Promise.all(
    kinds.map(kind =>
      stopVideos(target, kind).catch(e => {
        // eslint-disable-next-line no-console
        console.warn('[Qall] failed to stop the video', e)
      })
    )
  )
}
