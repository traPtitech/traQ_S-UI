import { vi } from 'vitest'

// Load the published Wasm from disk so tests can use the browser runtime without a server.
vi.mock('@traq-flavored-markdown/traq/browser', async () => {
  const { createTestRuntime } = await import('./lib/markdown/testRuntime')
  const runtime = await createTestRuntime()
  afterAll(() => runtime.dispose())
  return { createRuntime: async () => runtime }
})
