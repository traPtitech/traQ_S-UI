import type * as Nodes from '/@/lib/webrtc/noiseSuppressorNodes'

const library = vi.hoisted(() => ({
  loadRnnoise: vi.fn(),
  loadSpeex: vi.fn(),
  RnnoiseWorkletNode: vi.fn(),
  SpeexWorkletNode: vi.fn(),
  NoiseGateWorkletNode: vi.fn()
}))
vi.mock('@sapphi-red/web-noise-suppressor', () => library)

const context = {
  sampleRate: 48000,
  audioWorklet: { addModule: async () => undefined }
} as unknown as AudioContext

const errorPage = new TextEncoder().encode('<!doctype html>').buffer
const emptyModule = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]).buffer

describe('noiseSuppressorNodes', () => {
  // 取得したものを使い回すので、毎回読み込み直す
  let nodes: typeof Nodes

  beforeEach(async () => {
    vi.clearAllMocks()
    vi.resetModules()
    nodes = await import('/@/lib/webrtc/noiseSuppressorNodes')
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['createRnnoiseNode', library.loadRnnoise, library.RnnoiseWorkletNode],
    ['createSpeexNode', library.loadSpeex, library.SpeexWorkletNode]
  ] as const)(
    '%s downloads again after an error page',
    async (create, load, Node) => {
      load.mockResolvedValueOnce(errorPage).mockResolvedValue(emptyModule)

      await expect(nodes[create](context)).rejects.toThrow()
      expect(Node).not.toHaveBeenCalled()

      await nodes[create](context)
      expect(Node).toHaveBeenCalledExactlyOnceWith(context, {
        wasmBinary: emptyModule,
        maxChannels: 2
      })
    }
  )

  it.each([
    ['createRnnoiseNode', library.loadRnnoise],
    ['createSpeexNode', library.loadSpeex]
  ] as const)(
    '%s downloads again after a download that never ended',
    async (create, load) => {
      const limit = new AbortController()
      const timeout = vi
        .spyOn(AbortSignal, 'timeout')
        .mockReturnValueOnce(limit.signal)
      onTestFinished(() => timeout.mockRestore())
      load
        .mockImplementationOnce(
          (_: unknown, { signal }: { signal: AbortSignal }) =>
            new Promise((_, reject) => {
              signal.addEventListener('abort', () => reject(signal.reason))
            })
        )
        .mockResolvedValue(emptyModule)
      const creating = nodes[create](context)
      expect(timeout).toHaveBeenCalledExactlyOnceWith(60000)

      limit.abort()
      await expect(creating).rejects.toThrow()

      await expect(nodes[create](context)).resolves.toBeDefined()
    }
  )

  it('does not run RNNoise at a rate it does not support', async () => {
    library.loadRnnoise.mockResolvedValue(emptyModule)

    await expect(
      nodes.createRnnoiseNode({ ...context, sampleRate: 44100 })
    ).rejects.toThrow('44100')

    expect(library.RnnoiseWorkletNode).not.toHaveBeenCalled()
  })

  it('keeps silence flowing into the noise gate', async () => {
    const silence = { connect: vi.fn(), start: vi.fn() }
    const ConstantSourceNode = vi.fn(function () {
      return silence
    })
    vi.stubGlobal('ConstantSourceNode', ConstantSourceNode)

    const gate = await nodes.createNoiseGateNode(context, -50)

    expect(ConstantSourceNode).toHaveBeenCalledWith(context, { offset: 0 })
    expect(silence.connect).toHaveBeenCalledExactlyOnceWith(gate)
    expect(silence.start).toHaveBeenCalledOnce()
  })
})
