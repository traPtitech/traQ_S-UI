import type { LocalParticipant, Participant } from 'livekit-client'

/** 属性はだれでも書けるので、ほかの人のトラックを指していないか確かめられるよう、持ち主も持つ */
export type ScreenSharePair = Readonly<{
  identity: string
  videoSid: string
  audioSid: string
}>

const isTrackSid = (value: string) => value.startsWith('TR_')

/**
 * 参加者の属性にある、画面共有の映像と音声のSIDの対応。
 * 映像のSIDをキー、音声のSIDを値にして送るので、そうでない属性はほかの用途のものとして除く
 */
export const getScreenSharePairs = ({
  identity,
  attributes
}: Pick<Participant, 'identity' | 'attributes'>): ScreenSharePair[] =>
  Object.entries(attributes)
    .filter(sids => sids.every(isTrackSid))
    .map(([videoSid, audioSid]) => ({ identity, videoSid, audioSid }))

export const hasScreenSharePair = (
  participant: LocalParticipant,
  videoSid: string
) => getScreenSharePairs(participant).some(pair => pair.videoSid === videoSid)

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
