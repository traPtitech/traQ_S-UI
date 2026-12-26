export const noiseSuppressionTypes = [
  'browser',
  'rnnoise',
  'speex',
  'none'
] as const
export type NoiseSuppressionType = (typeof noiseSuppressionTypes)[number]

export const isNoiseSuppressionType = (
  value: string
): value is NoiseSuppressionType => {
  return (noiseSuppressionTypes as readonly string[]).includes(value)
}
