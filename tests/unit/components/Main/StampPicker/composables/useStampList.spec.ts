import type { Stamp } from '@traptitech/traq'

import { computed, effectScope, nextTick, ref } from 'vue'

import useStampList from '/@/components/Main/StampPicker/composables/useStampList'
import { useStampCategory } from '/@/store/domain/stampCategory'
import { useStampRecommendations } from '/@/store/domain/stampRecommendations'
import { useStampPalettesStore } from '/@/store/entities/stampPalettes'
import { useStampsStore } from '/@/store/entities/stamps'
import type { StampSet } from '/@/store/ui/stampPickerSettings'

vi.mock('/@/store/domain/stampCategory', () => ({
  useStampCategory: vi.fn()
}))
vi.mock('/@/store/domain/stampHistory', () => ({
  useStampHistory: () => ({ recentStampIds: ref([]) })
}))
vi.mock('/@/store/domain/stampRecommendations', () => ({
  useStampRecommendations: vi.fn()
}))
vi.mock('/@/store/entities/stampPalettes', () => ({
  useStampPalettesStore: vi.fn()
}))
vi.mock('/@/store/entities/stamps', () => ({
  useStampsStore: vi.fn()
}))

describe('useStampList', () => {
  const topStampIds = ref<string[]>([])
  const topStampIdsFetched = ref(true)
  const stampsMap = ref(new Map<string, Stamp>())
  const scopes: ReturnType<typeof effectScope>[] = []

  const openPicker = (
    stampSet: StampSet = { type: 'recommendation', id: '' }
  ) => {
    const scope = effectScope()
    scopes.push(scope)
    const currentStampSet = ref<StampSet>(stampSet)
    const list = scope.run(() => useStampList(currentStampSet))
    if (!list) throw new Error('Picker scope is inactive')
    return { ...list, currentStampSet, close: () => scope.stop() }
  }

  beforeEach(() => {
    topStampIds.value = ['a', 'b']
    topStampIdsFetched.value = true
    stampsMap.value = new Map(['a', 'b', 'c'].map(id => [id, createStamp(id)]))
    vi.mocked(useStampRecommendations, { partial: true }).mockReturnValue({
      stampRecommendations: computed(() => topStampIds.value),
      stampRecommendationsAvailable: topStampIdsFetched
    })
    vi.mocked(useStampsStore, { partial: true }).mockReturnValue({
      stampsMap,
      stampsAvailable: ref(true)
    })
    vi.mocked(useStampCategory, { partial: true }).mockReturnValue({
      traQStampCategory: ref({ name: 'traq', stampIds: ['a', 'b', 'c'] }),
      unicodeStampCategories: ref([])
    })
    vi.mocked(useStampPalettesStore, { partial: true }).mockReturnValue({
      stampPalettesMap: ref(new Map())
    })
  })

  afterEach(() => {
    for (const scope of scopes.splice(0)) scope.stop()
  })

  it('keeps the order while open and uses the latest order when reopened', async () => {
    const picker = openPicker()
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['a', 'b'])

    topStampIds.value = ['b', 'c', 'a']
    await nextTick()

    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['a', 'b'])

    picker.close()
    const reopened = openPicker()
    expect(reopened.stamps.value.map(stamp => stamp.id)).toEqual([
      'b',
      'c',
      'a'
    ])
  })

  it('uses the latest order after clearing a search and then keeps it fixed', async () => {
    const picker = openPicker()
    picker.filterState.query = 'cc'
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['c'])

    topStampIds.value = ['c', 'b', 'a']
    await nextTick()
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['c'])

    picker.filterState.query = ''
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['c', 'b', 'a'])

    topStampIds.value = ['a', 'b', 'c']
    await nextTick()
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['c', 'b', 'a'])
  })

  it('uses the latest order after returning from another stamp set', async () => {
    const picker = openPicker()
    picker.currentStampSet.value = { type: 'category', id: 'traq' }
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['a', 'b', 'c'])

    topStampIds.value = ['c', 'b', 'a']
    await nextTick()
    picker.currentStampSet.value = { type: 'recommendation', id: '' }
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['c', 'b', 'a'])

    topStampIds.value = ['a', 'b', 'c']
    await nextTick()
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['c', 'b', 'a'])
  })

  it('captures the latest order when first switching to recommendations', async () => {
    const picker = openPicker({ type: 'category', id: 'traq' })
    topStampIds.value = ['c', 'b', 'a']
    await nextTick()

    picker.currentStampSet.value = { type: 'recommendation', id: '' }
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['c', 'b', 'a'])
  })

  it('shows the first fetched list if opened before recommendations load', async () => {
    topStampIds.value = []
    topStampIdsFetched.value = false
    const picker = openPicker()
    expect(picker.stamps.value).toEqual([])

    topStampIds.value = ['b', 'a']
    topStampIdsFetched.value = true
    await nextTick()
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['b', 'a'])

    topStampIds.value = ['a', 'b']
    await nextTick()
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['b', 'a'])
  })

  it('does not freeze local usage recorded before the initial fetch completes', async () => {
    topStampIds.value = []
    topStampIdsFetched.value = false
    const picker = openPicker()

    topStampIds.value = ['c']
    await nextTick()
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['c'])

    topStampIds.value = ['b', 'a', 'c']
    topStampIdsFetched.value = true
    await nextTick()
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['b', 'a', 'c'])

    topStampIds.value = ['c', 'b', 'a']
    await nextTick()
    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['b', 'a', 'c'])
  })

  it('keeps an empty fetched list fixed until the picker is reopened', async () => {
    topStampIds.value = []
    const picker = openPicker()

    topStampIds.value = ['c']
    await nextTick()
    expect(picker.stamps.value).toEqual([])

    picker.close()
    const reopened = openPicker()
    expect(reopened.stamps.value.map(stamp => stamp.id)).toEqual(['c'])
  })

  it('omits stamps deleted while the picker is open', () => {
    const picker = openPicker()
    stampsMap.value.delete('a')

    expect(picker.stamps.value.map(stamp => stamp.id)).toEqual(['b'])
  })
})

const createStamp = (id: string): Stamp => ({
  id,
  name: id.repeat(2),
  fileId: `${id}-file`,
  isUnicode: false,
  creatorId: 'user',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z'
})
