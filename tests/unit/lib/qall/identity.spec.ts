import { isSoundboardIdentity, userIdFromIdentity } from '/@/lib/qall/identity'

describe('identity helpers', () => {
  const userId = '0193b7a5-6d5c-7c2e-8a3b-2f7f0e1a2b3c'
  const identity = `${userId}_0193b7a5-6d5c-7c2e-8a3b-2f7f0e1a2b3d`

  it('extracts the user id from an identity', () => {
    expect(userIdFromIdentity(identity)).toBe(userId)
  })

  it('detects soundboard participants', () => {
    expect(
      isSoundboardIdentity('soundboard-0193b7a5-6d5c-7c2e-8a3b-2f7f0e1a2b3d')
    ).toBe(true)
    expect(isSoundboardIdentity(identity)).toBe(false)
  })
})
