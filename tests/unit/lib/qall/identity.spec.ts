import {
  getDevicePositions,
  groupByDevice,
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

  describe('getDevicePositions', () => {
    const other = '0193b7a5-6d5c-7c2e-8a3b-2f7f0e1a2b40'
    const pc = `${userId}_0193b7a5-6d5c-7c2e-8a3b-000000000001`
    const phone = `${userId}_0193b7a5-6d5c-7c2e-8a3b-000000000002`
    const someoneElse = `${other}_0193b7a5-6d5c-7c2e-8a3b-000000000003`

    it('numbers the devices of each user regardless of the order', () => {
      expect(getDevicePositions([someoneElse, phone, pc])).toEqual(
        new Map([
          [pc, { number: 1, count: 2 }],
          [phone, { number: 2, count: 2 }],
          [someoneElse, { number: 1, count: 1 }]
        ])
      )
    })

    it('counts an identity listed twice once', () => {
      expect(getDevicePositions([pc, pc]).get(pc)).toEqual({
        number: 1,
        count: 1
      })
    })
  })

  describe('groupByDevice', () => {
    const other = '0193b7a5-6d5c-7c2e-8a3b-2f7f0e1a2b40'
    const pc = `${userId}_0193b7a5-6d5c-7c2e-8a3b-000000000001`
    const phone = `${userId}_0193b7a5-6d5c-7c2e-8a3b-000000000002`
    const someoneElse = `${other}_0193b7a5-6d5c-7c2e-8a3b-000000000003`

    it('lists the devices of a user together in the order of their labels', () => {
      const rows = groupByDevice([phone, someoneElse, pc], row => row)

      expect(rows).toEqual([pc, phone, someoneElse])
      const positions = getDevicePositions(rows)
      expect(rows.map(row => positions.get(row)?.number)).toEqual([1, 2, 1])
    })
  })
})
