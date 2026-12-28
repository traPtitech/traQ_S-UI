import { isAxiosError } from 'axios'

/** ルームのメタデータから、ウェビナーかを読む */
export const parseIsWebinar = (metadata: string | undefined) => {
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

/** サーバーが返す文言。種類を表すコードがないので、これで見分ける */
const NO_SPEAKER_LEFT_MESSAGE =
  'at least one active user must keep the speaking permission'

/** 発言権限を持つ人が1人もいなくなるので、外せなかったか */
export const isNoSpeakerLeftError = (e: unknown) =>
  isAxiosError<{ message?: string }>(e) &&
  e.response?.data?.message === NO_SPEAKER_LEFT_MESSAGE

/** 返事がなく、サーバーが変更したかどうか分からないか */
export const hasNoResponse = (e: unknown) => isAxiosError(e) && !e.response
