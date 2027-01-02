export const connectionStatuses = [
  'restarting',
  'reconnecting',
  'unavailable',
  'offline',
  'recovered'
] as const

export type ConnectionStatus = (typeof connectionStatuses)[number]
