import { computed, ref } from 'vue'

import { createEntityCache } from '/@/lib/cache/entityCache'

const setup = (limit: number) => {
  const entities = ref(new Map<string, string>()).value
  return { entities, ...createEntityCache(entities, limit) }
}

describe('entity cache', () => {
  it('最後の利用者が手放すまで保護し、同じ利用者の重複登録を無視する', () => {
    const cache = setup(0)
    const channel = cache.createOwner()
    const quote = cache.createOwner()

    channel.add('a')
    channel.add('a')
    cache.set('a', 'first')
    quote.add('a')
    channel.dispose()
    channel.dispose()

    expect(cache.entities.get('a')).toBe('first')
    quote.delete('a')
    expect(cache.entities.size).toBe(0)
  })

  it('未使用になった順に回収し、Vue に削除を伝える', () => {
    const cache = setup(2)
    const owner = cache.createOwner()
    const b = computed(() => cache.entities.get('b'))

    cache.set('a', 'A')
    cache.set('b', 'B')
    expect(b.value).toBe('B')
    owner.add('a')
    owner.delete('a')
    cache.set('c', 'C')

    expect(b.value).toBeUndefined()
    expect([...cache.entities.keys()]).toEqual(['a', 'c'])
  })

  it('削除や再取得のあとも未使用枠を正しく数える', () => {
    const cache = setup(1)
    const owner = cache.createOwner()

    cache.set('a', 'A')
    cache.invalidate('a')
    owner.add('b')
    cache.set('b', 'B')
    cache.invalidate('b')
    cache.set('b', 'updated')
    cache.set('c', 'C')

    expect(cache.entities.size).toBe(2)
    owner.dispose()
    owner.add('c')
    cache.set('c', 'next')
    cache.set('d', 'D')
    expect([...cache.entities.keys()]).toEqual(['d'])
  })
})
