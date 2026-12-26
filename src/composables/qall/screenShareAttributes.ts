import type { LocalParticipant, Participant } from 'livekit-client'

const isTrackSid = (value: string) => value.startsWith('TR_')

/**
 * 参加者の属性にある、画面共有の映像と音声のSIDの対応。
 * 映像のSIDをキー、音声のSIDを値にして送るので、そうでない属性はほかの用途のものとして除く
 */
export const getScreenSharePairs = ({
  attributes
}: Pick<Participant, 'attributes'>) =>
  Object.entries(attributes).filter(
    ([videoSid, audioSid]) => isTrackSid(videoSid) && isTrackSid(audioSid)
  )

export const hasScreenSharePair = (
  participant: LocalParticipant,
  videoSid: string
) => getScreenSharePairs(participant).some(([sid]) => sid === videoSid)

export const sendScreenSharePair = (
  participant: LocalParticipant,
  videoSid: string,
  audioSid: string,
  /** 一緒に消す対応の、映像のSID */
  endedVideoSids: string[] = []
) =>
  participant.setAttributes({
    ...Object.fromEntries(endedVideoSids.map(sid => [sid, ''])),
    [videoSid]: audioSid
  })

export const clearScreenSharePair = (
  participant: LocalParticipant,
  videoSid: string
) => participant.setAttributes({ [videoSid]: '' })
