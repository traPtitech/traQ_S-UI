import { beforeEach, describe, expect, it, vi } from 'vitest'

import useMarkdownInternalHandler from '../../../../src/composables/markdown/useMarkdownInternalHandler'

const { push, resolve, openFileModal, currentRoute, router } = vi.hoisted(
  () => {
    const push = vi.fn()
    const resolve = vi.fn()
    const currentRoute = {
      value: {
        name: 'channel',
        path: '/channels/test',
        query: { message: 'message-id' },
        hash: '#hash'
      }
    }
    return {
      push,
      resolve,
      openFileModal: vi.fn(),
      currentRoute,
      router: { push, resolve, currentRoute }
    }
  }
)
vi.mock('vue-router', () => ({
  useRouter: () => router
}))
vi.mock('/@/router', () => ({
  RouteName: { NotFound: 'not-found', File: 'File', Index: 'index' },
  // replaceで開くかpushで遷移するかの分岐自体は
  // modalFileQuery.spec.ts で直接テストされているため、
  // ここでは openFileModal に渡されることだけを見る
  openFileModal
}))
vi.mock('/@/lib/apis', () => ({ embeddingOrigin: 'https://example.com' }))

const clickLink = (
  onClick: (event: MouseEvent) => void,
  href = 'https://example.com/channels/test'
) => {
  const body = document.createElement('div')
  body.className = 'markdown-body'
  const anchor = document.createElement('a')
  anchor.href = href
  anchor.target = '_blank'
  body.append(anchor)
  body.addEventListener('click', onClick)
  const event = new MouseEvent('click', {
    bubbles: true,
    cancelable: true
  })
  anchor.dispatchEvent(event)
  return event
}

describe('useMarkdownInternalHandler', () => {
  beforeEach(() => {
    currentRoute.value = {
      name: 'channel',
      path: '/channels/test',
      query: { message: 'message-id' },
      hash: '#hash'
    }
    push.mockClear()
    openFileModal.mockReset()
    resolve.mockReset()
    resolve.mockReturnValue({ matched: [{ name: 'channel' }] })
  })

  it('opens /files/:id links as a file modal on the current screen', () => {
    resolve.mockReturnValue({
      name: 'File',
      params: { id: 'file-id' },
      matched: [{ name: 'File' }]
    })
    const { onClick } = useMarkdownInternalHandler()
    const event = clickLink(onClick, 'https://example.com/files/file-id')

    expect(event.defaultPrevented).toBe(true)
    expect(openFileModal).toHaveBeenCalledWith(
      router,
      currentRoute.value,
      'file-id'
    )
    expect(push).not.toHaveBeenCalled()
  })

  it.each([
    ['message', '/messages/message-id'],
    ['index', '/']
  ])(
    'opens /files/:id links via openFileModal on the %s route',
    (name, path) => {
      currentRoute.value = {
        name,
        path,
        query: { message: 'message-id' },
        hash: ''
      }
      resolve.mockReturnValue({
        name: 'File',
        params: { id: 'file-id' },
        matched: [{ name: 'File' }]
      })
      const { onClick } = useMarkdownInternalHandler()
      clickLink(onClick, 'https://example.com/files/file-id')

      expect(openFileModal).toHaveBeenCalledWith(
        router,
        currentRoute.value,
        'file-id'
      )
      expect(push).not.toHaveBeenCalled()
    }
  )

  it('navigates without a beforeNavigate callback', () => {
    const { onClick } = useMarkdownInternalHandler()
    const event = clickLink(onClick)

    expect(event.defaultPrevented).toBe(true)
    expect(push).toHaveBeenCalledWith('/channels/test')
  })

  it('logs cleanup errors without navigating', async () => {
    const error = new Error('Modal cleanup failed')
    const logError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    try {
      const beforeNavigate = vi.fn().mockRejectedValue(error)
      const { onClick } = useMarkdownInternalHandler(beforeNavigate)
      clickLink(onClick)

      await Promise.resolve()
      expect(logError).toHaveBeenCalledWith(error)
      expect(push).not.toHaveBeenCalled()
    } finally {
      logError.mockRestore()
    }
  })
  it('waits for modal cleanup before navigating', async () => {
    let finish!: () => void
    const beforeNavigate = vi.fn(
      () =>
        new Promise<void>(resolve => {
          finish = resolve
        })
    )
    const { onClick } = useMarkdownInternalHandler(beforeNavigate)
    const event = clickLink(onClick)

    expect(event.defaultPrevented).toBe(true)
    expect(beforeNavigate).toHaveBeenCalledOnce()
    expect(push).not.toHaveBeenCalled()

    finish()
    await Promise.resolve()
    expect(push).toHaveBeenCalledWith('/channels/test')
  })
})
