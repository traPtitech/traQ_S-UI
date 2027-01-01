import { createRefreshController } from '/@/lib/basic/refreshController'

const setup = () => {
  const first = Promise.withResolvers<number>()
  const next = Promise.withResolvers<number>()
  const load = vi
    .fn<() => Promise<number>>()
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(next.promise)
  const applied: { value: number; changes: string[] }[] = []
  const controller = createRefreshController({
    load,
    createBuffer: () => new Array<string>(),
    apply: (value, changes) => applied.push({ value, changes })
  })
  return { controller, first, next, load, applied }
}

it.each([
  { events: ['queueRefresh', 'queueRefresh'], keep: true },
  { events: ['queueRefresh', 'invalidate'], keep: false },
  { events: ['invalidate', 'queueRefresh'], keep: false }
] as const)(
  'coalesces $events with a fresh buffer for each attempt',
  async ({ events, keep }) => {
    const { controller, first, next, load, applied } = setup()
    const result = controller.refresh()
    controller.buffer?.push('first')

    for (const event of events) expect(controller[event]()).toBe(result)
    expect(load).toHaveBeenCalledOnce()

    first.resolve(1)
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    controller.buffer?.push('next')
    next.resolve(2)
    await result

    expect(applied).toEqual([
      ...(keep ? [{ value: 1, changes: ['first'] }] : []),
      { value: 2, changes: ['next'] }
    ])
    expect(controller.buffer).toBeUndefined()
  }
)

it('discards stale errors and queues without releasing a new request', async () => {
  const { controller, first, next, load, applied } = setup()
  const previous = controller.refresh()
  void controller.invalidate()
  const latest = controller.restart()
  first.reject(new Error('offline'))
  await previous
  expect(controller.refresh()).toBe(latest)
  expect(load).toHaveBeenCalledTimes(2)
  next.resolve(2)
  await latest
  expect(applied).toEqual([{ value: 2, changes: [] }])
})

it('releases the request if applying the response throws', async () => {
  const apply = vi.fn().mockImplementationOnce(() => {
    throw new Error('invalid data')
  })
  const controller = createRefreshController({ load: async () => 1, apply })
  await expect(controller.refresh()).rejects.toThrow('invalid data')
  await controller.refresh()
  expect(apply).toHaveBeenCalledTimes(2)
})
