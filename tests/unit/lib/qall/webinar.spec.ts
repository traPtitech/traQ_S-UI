import { AxiosError, AxiosHeaders } from 'axios'

import { isNoSpeakerLeftError } from '/@/lib/qall/webinar'

const badRequest = (data: unknown) =>
  new AxiosError('failed', undefined, undefined, undefined, {
    status: 400,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data
  })

describe('isNoSpeakerLeftError', () => {
  // traQ の router/v3/qall.go が返す文言
  it('is true for what the server says when nobody could speak anymore', () => {
    const message = 'at least one active user must keep the speaking permission'
    expect(isNoSpeakerLeftError(badRequest({ message }))).toBe(true)
  })

  it.each([
    badRequest({ message: 'user not found' }),
    badRequest(undefined),
    new Error('at least one active user must keep the speaking permission')
  ])('is false for other failures', e => {
    expect(isNoSpeakerLeftError(e)).toBe(false)
  })
})
