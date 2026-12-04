import { speakingPermissionErrors } from '/@/lib/qall/webinar'

describe('speakingPermissionErrors', () => {
  it('reads failures from the current response', () => {
    expect(
      speakingPermissionErrors({
        results: [
          { participantId: 'a', status: 'success' },
          { participantId: 'b', status: 'error', errorMessage: 'boom' }
        ]
      })
    ).toEqual(['boom'])
  })

  it('reads failures from the response of older servers', () => {
    expect(
      speakingPermissionErrors([
        { participantId: 'a', status: 'success' },
        { participantId: 'b', status: 'failed', error: 'boom' }
      ])
    ).toEqual(['boom'])
  })

  it('treats an empty response as success', () => {
    expect(speakingPermissionErrors(undefined)).toEqual([])
    expect(speakingPermissionErrors({ results: [] })).toEqual([])
  })
})
