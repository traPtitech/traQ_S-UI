type Milestone =
  'authenticated' | 'channels' | 'websocket-ready' | 'message-mounted'

const measured = new Set<Milestone>()
let start: number | undefined

export const startMeasurement = () => {
  start = performance.now()
}

// User Timing のみを使い、画面を切り替えても起動時の値を保持する。
export const measureStartup = (milestone: Milestone) => {
  if (start === undefined || measured.has(milestone)) return

  measured.add(milestone)
  performance.measure?.(`traQ:startup:${milestone}`, { start })
}
