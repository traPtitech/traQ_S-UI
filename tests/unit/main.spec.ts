const { initializeMeta, createApp, app, setupGlobalFuncs } = vi.hoisted(() => {
  const app = { use: vi.fn(), mount: vi.fn(), config: {} }
  return {
    initializeMeta: vi.fn(),
    createApp: vi.fn(() => app),
    app,
    setupGlobalFuncs: vi.fn()
  }
})

vi.mock('vue', () => ({ createApp }))
vi.mock('/@/lib/apis', () => ({ initializeMeta }))
vi.mock('/@/App.vue', () => ({ default: {} }))
vi.mock('/@/bool-attr', () => ({ default: {} }))
vi.mock('/@/router', () => ({ default: {} }))
vi.mock('/@/store', () => ({ default: {} }))
vi.mock('/@/markdown-bridge', () => ({ setupGlobalFuncs }))
vi.mock('/@/lib/stampCache', () => ({ deleteStampCacheIDB: vi.fn() }))

it('starts route loading while waiting for metadata before mounting', async () => {
  const meta = Promise.withResolvers<void>()
  initializeMeta.mockReturnValue(meta.promise)

  await import('/@/main')

  expect(initializeMeta).toHaveBeenCalledOnce()
  expect(setupGlobalFuncs).not.toHaveBeenCalled()
  expect(createApp).toHaveBeenCalledOnce()
  expect(app.use).toHaveBeenCalled()
  expect(app.mount).not.toHaveBeenCalled()

  meta.resolve()

  await vi.waitFor(() => {
    expect(setupGlobalFuncs).toHaveBeenCalledOnce()
    expect(app.mount).toHaveBeenCalledWith('#app')
  })
})
