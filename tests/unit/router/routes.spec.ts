import { rewriteChannelLocation } from '/@/router/routes'

describe('rewriteChannelLocation', () => {
  const paths = { oldPath: 'general', newPath: 'team/general' }

  test.each(['', '/child', '/child/thread-id'])(
    'preserves the query and hash when moving /channels/general%s',
    suffix => {
      const route = {
        path: `/channels/general${suffix}`,
        query: { file: 'file-id', message: 'message-id' },
        hash: '#section'
      }

      expect(rewriteChannelLocation(route, paths)).toEqual({
        ...route,
        path: `/channels/team/general${suffix}`
      })
    }
  )

  test('ignores another channel with the same prefix', () => {
    const route = { path: '/channels/general2', query: {}, hash: '' }

    expect(rewriteChannelLocation(route, paths)).toBeNull()
  })
})
