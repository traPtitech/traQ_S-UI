import {
  arrangeDevices,
  isSoundboardIdentity,
  userIdFromIdentity
} from '/@/lib/qall/identity'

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

  it('lists the devices of a user together, numbered whatever order they came in', () => {
    const other = '0193b7a5-6d5c-7c2e-8a3b-2f7f0e1a2b40'
    const pc = `${userId}_0193b7a5-6d5c-7c2e-8a3b-000000000001`
    const phone = `${userId}_0193b7a5-6d5c-7c2e-8a3b-000000000002`
    const someoneElse = `${other}_0193b7a5-6d5c-7c2e-8a3b-000000000003`

    const devices = arrangeDevices([
      { identity: phone, isLocal: true },
      { identity: someoneElse, isLocal: false },
      { identity: pc, isLocal: false }
    ])

    expect(devices).toEqual([
      {
        identity: pc,
        isLocal: false,
        userId,
        position: { number: 1, count: 2 }
      },
      {
        identity: phone,
        isLocal: true,
        userId,
        position: { number: 2, count: 2 }
      },
      {
        identity: someoneElse,
        isLocal: false,
        userId: other,
        position: { number: 1, count: 1 }
      }
    ])
  })
})
