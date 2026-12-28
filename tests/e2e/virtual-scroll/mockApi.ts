import { readFileSync } from 'node:fs'

import type { Connect, Plugin } from 'vite'

const icon = readFileSync(
  new URL('../../../public/img/icons/favicon-32x32.png', import.meta.url)
)

const mockApi: Connect.NextHandleFunction = (req, res, next) => {
  const path = req.url?.split('?')[0]
  if (!path?.startsWith('/api/v3/')) return next()

  const json = (body: unknown) => {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(body))
  }

  if (path === '/api/v3/meta') {
    json({ canonicalOrigin: 'http://127.0.0.1:4175' })
  } else if (path === '/api/v3/users/me') {
    json({
      id: 'me',
      name: 'e2e',
      displayName: 'E2E',
      state: 1,
      bot: false,
      iconFileId: 'icon',
      updatedAt: '2026-01-01T00:00:00Z',
      groups: [],
      homeChannel: null
    })
  } else if (path === '/api/v3/files/icon') {
    res.setHeader('Content-Type', 'image/png')
    res.end(icon)
  } else if (
    [
      '/api/v3/users',
      '/api/v3/groups',
      '/api/v3/stamps',
      '/api/v3/activity/onlines'
    ].includes(path)
  ) {
    json([])
  } else {
    res.statusCode = 501
    res.end()
  }
}

export const mockApiPlugin: Plugin = {
  name: 'mock-virtual-scroll-api',
  configureServer(server) {
    server.middlewares.use(mockApi)
  },

  configurePreviewServer(server) {
    server.middlewares.use(mockApi)
  }
}
