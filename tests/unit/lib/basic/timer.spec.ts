import { rAF, wait, waitAtMost } from '/@/lib/basic/timer'

describe('wait', () => {
  it('can wait', async () => {
    const before = Date.now()
    const p = wait(100)
    await expect(p).resolves.toBeUndefined()
    const after = Date.now()

    expect(after - before).toBeGreaterThanOrEqual(100 - 1) // 精度の問題か99になることがある
  })
})

describe('waitAtMost', () => {
  it('gives the result that is ready in time', async () => {
    await expect(waitAtMost(Promise.resolve('done'), 10)).resolves.toBe('done')
  })

  it('gives up waiting for what does not end', async () => {
    const endless = new Promise(() => undefined)
    await expect(waitAtMost(endless, 10)).resolves.toBeUndefined()
  })

  it('passes a failure on', async () => {
    const failure = Promise.reject(new Error('failed'))
    await expect(waitAtMost(failure, 10)).rejects.toThrow('failed')
  })
})

describe('rAF', () => {
  beforeEach(() => {
    const spy = vi.spyOn(global, 'requestAnimationFrame')
    spy.mockClear()
  })

  it('can wait', async () => {
    const p = rAF()

    expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
    expect(requestAnimationFrame).toHaveBeenLastCalledWith(expect.any(Function))

    await expect(p).resolves.toEqual(expect.any(Number))
  })
})
