import 'fake-indexeddb/auto'
import { createPinia, setActivePinia } from 'pinia'

describe('useQall', () => {
  // チャンネル一覧が読み込むので、読み込めないとQallを使わない人もtraQを開けない
  it('can be loaded where the browser has no Web Audio', async () => {
    setActivePinia(createPinia())
    expect(globalThis.AudioContext).toBeUndefined()

    await expect(import('/@/composables/qall/useQall')).resolves.toHaveProperty(
      'useQall'
    )
  })
})
