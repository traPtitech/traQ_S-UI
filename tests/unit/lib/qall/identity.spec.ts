import {
  deviceLabelOf,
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

  describe('deviceLabelOf', () => {
    const other = '0193b7a5-6d5c-7c2e-8a3b-2f7f0e1a2b40'
    const pc = `${userId}_0193b7a5-6d5c-7c2e-8a3b-000000000001`
    const phone = `${userId}_0193b7a5-6d5c-7c2e-8a3b-000000000002`
    const someoneElse = `${other}_0193b7a5-6d5c-7c2e-8a3b-000000000003`

    it('has no label while the user joins from one device', () => {
      expect(deviceLabelOf(pc, [pc, someoneElse])).toBeUndefined()
    })

    it('counts devices that do not publish a microphone', () => {
      expect(deviceLabelOf(pc, [someoneElse, phone, pc])).toBe('端末1')
      expect(deviceLabelOf(phone, [pc, phone])).toBe('端末2')
    })

    it('labels a device missing from the participant list', () => {
      expect(deviceLabelOf(phone, [pc])).toBe('端末2')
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
      expect(rows.map(row => deviceLabelOf(row, rows))).toEqual([
        '端末1',
        '端末2',
        undefined
      ])
    })
  })
})
