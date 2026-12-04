import { LoggerNames, getLogger } from 'livekit-client'

import { configureLiveKitLogger } from '/@/lib/qall/livekitLogger'

const spyConsole = () => ({
  error: vi.spyOn(console, 'error').mockImplementation(() => undefined),
  info: vi.spyOn(console, 'info').mockImplementation(() => undefined),
  log: vi.spyOn(console, 'log').mockImplementation(() => undefined)
})

describe('configureLiveKitLogger', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([true, false])(
    'drops the known harmless data channel error (development: %s)',
    development => {
      const spies = spyConsole()
      configureLiveKitLogger({ development })

      getLogger(LoggerNames.Engine).error(
        "publisher data channel 'DATA_TRACK_LOSSY' closed unexpectedly",
        { room: 'room' }
      )
      expect(spies.error).not.toHaveBeenCalled()
    }
  )

  it('keeps other errors', () => {
    const spies = spyConsole()
    configureLiveKitLogger({ development: false })

    getLogger(LoggerNames.Engine).error('something went wrong')
    expect(spies.error).toHaveBeenCalled()
  })

  it('hides info logs outside development', () => {
    const spies = spyConsole()
    configureLiveKitLogger({ development: false })

    getLogger(LoggerNames.Engine).info('connection state changed')
    expect(spies.info).not.toHaveBeenCalled()
    expect(spies.log).not.toHaveBeenCalled()
  })

  it('shows info logs in development', () => {
    const spies = spyConsole()
    configureLiveKitLogger({ development: true })

    getLogger(LoggerNames.Engine).info('connection state changed')
    expect(spies.info.mock.calls.length + spies.log.mock.calls.length).toBe(1)
  })
})
