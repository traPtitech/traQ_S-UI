import { masterVolumeToGain } from '/@/lib/qall/audio'

describe('masterVolumeToGain', () => {
  it('maps the displayed percentage to the gain', () => {
    expect(masterVolumeToGain(0.5)).toBe(1)
    expect(masterVolumeToGain(1)).toBe(2)
    expect(masterVolumeToGain(0)).toBe(0)
  })

  it('does not return a negative gain', () => {
    expect(masterVolumeToGain(-1)).toBe(0)
  })
})
