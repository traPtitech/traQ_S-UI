import { QueryClient } from '@tanstack/vue-query'

import { fileMetaOptions, ogpOptions } from '/@/queries/messageResources'

const api = vi.hoisted(() => ({ getFileMeta: vi.fn(), getOgp: vi.fn() }))

vi.mock('/@/lib/apis', () => ({ default: api }))

describe('message resources', () => {
  it('表示箇所が複数でもファイルの取得中と取得後の結果を共有する', async () => {
    const client = new QueryClient()
    const file = { id: 'file' }
    api.getFileMeta.mockResolvedValue({ data: file })

    const fetch = () => client.ensureQueryData(fileMetaOptions(file.id))
    expect(await Promise.all([fetch(), fetch()])).toEqual([file, file])
    expect(await fetch()).toEqual(file)
    expect(api.getFileMeta).toHaveBeenCalledTimes(1)
    client.clear()
  })

  it('OGP が空の場合も再表示でリクエストを繰り返さない', async () => {
    const client = new QueryClient()
    api.getOgp.mockResolvedValue({ data: { type: 'empty' } })

    const fetch = () => client.fetchQuery(ogpOptions('https://example.com/'))
    expect(await fetch()).toBeNull()
    expect(await fetch()).toBeNull()
    expect(api.getOgp).toHaveBeenCalledTimes(1)
    client.clear()
  })
})
