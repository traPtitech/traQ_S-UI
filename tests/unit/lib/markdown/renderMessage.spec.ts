import type { Message } from '@traptitech/traq'

import { computed, ref } from 'vue'

import { renderMessage } from '/@/lib/markdown/renderMessage'

const path = ref('/channels/before')
vi.mock('/@/lib/markdown/markdown', () => ({
  renderIfReady: () => ({ renderedText: path.value, embeddings: [] })
}))
vi.mock('/@/lib/markdown/previewUrls', () => ({ previewUrls: () => [] }))

it('同じ投稿の描画結果を再利用し、参照先の変更時に更新する', async () => {
  const message = { content: 'channel link' } as Message
  const rendered = computed(() => renderMessage(message))
  const original = await rendered.value
  expect(original.content).toBe('/channels/before')
  expect(renderMessage(message)).toBe(original)

  path.value = '/channels/after'
  expect((await rendered.value).content).toBe('/channels/after')
  expect(renderMessage(message)).toBe(rendered.value)
})
