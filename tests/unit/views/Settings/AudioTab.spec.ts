import type { SoundboardItem } from '@traptitech/traq'

import { flushPromises, mount } from '@vue/test-utils'
import { AxiosError, AxiosHeaders } from 'axios'
import { createPinia, setActivePinia } from 'pinia'

import boolAttr from '/@/bool-attr'
import FormButton from '/@/components/UI/FormButton.vue'
import { useStampPicker } from '/@/store/ui/stampPicker'
import AudioTab from '/@/views/Settings/AudioTab.vue'

const toast = vi.hoisted(() => ({
  addErrorToast: vi.fn(),
  addSuccessToast: vi.fn()
}))
vi.mock('/@/store/ui/toast', () => ({ useToastStore: () => toast }))
const apis = vi.hoisted(() => ({
  getSoundboardList: vi.fn(
    async (): Promise<{ data: Partial<SoundboardItem>[] }> => ({ data: [] })
  ),
  postSoundboard: vi.fn()
}))
vi.mock('/@/lib/apis', () => ({ default: apis }))
const fetches = vi.hoisted(() => ({
  fetchStamps: vi.fn(),
  fetchStampPalettes: vi.fn(),
  fetchStampHistory: vi.fn(),
  fetchStampRecommendations: vi.fn()
}))
vi.mock('/@/store/entities/stamps', () => ({ useStampsStore: () => fetches }))
vi.mock('/@/store/domain/stampHistory', () => ({
  useStampHistory: () => fetches
}))
vi.mock('/@/store/domain/stampRecommendations', () => ({
  useStampRecommendations: () => fetches
}))
vi.mock('/@/store/entities/stampPalettes', async () => {
  const { ref } = await import('vue')
  return {
    useStampPalettesStore: () => ({
      ...fetches,
      nonEmptyStampPaletteIds: ref([])
    })
  }
})
vi.mock('/@/components/UI/AStamp.vue', () => ({
  default: { render: () => null }
}))

const selectFile = async (name: string) => {
  const wrapper = mount(AudioTab, { global: { plugins: [boolAttr] } })
  await flushPromises()
  const input = wrapper.get('input[type="file"]')
  Object.defineProperty(input.element, 'files', {
    value: [new File(['sound'], name, { type: 'audio/mpeg' })]
  })
  await input.trigger('change')
  return wrapper
}

const rejection = (status: number) =>
  new AxiosError('failed', undefined, undefined, undefined, {
    status,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
    data: {}
  })

describe('AudioTab', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  it('loads what the stamp picker needs, also when it is opened directly', () => {
    mount(AudioTab, { global: { plugins: [boolAttr] } })

    for (const fetch of Object.values(fetches)) {
      expect(fetch).toHaveBeenCalledOnce()
    }
  })

  it('closes its stamp picker when it is left', async () => {
    const { isStampPickerShown } = useStampPicker()
    const wrapper = await selectFile('sound.mp3')
    wrapper
      .findAllComponents(FormButton)
      .find(b => b.props('label') === 'アイコンスタンプを選択 (任意)')
      ?.vm.$emit('click')
    expect(isStampPickerShown.value).toBe(true)

    wrapper.unmount()
    expect(isStampPickerShown.value).toBe(false)
  })

  it('keeps the name from the file within what the server accepts', async () => {
    const wrapper = await selectFile(`${'🔊'.repeat(40)}.mp3`)

    const nameInput = wrapper.get<HTMLInputElement>('#audioName')
    expect(nameInput.element.value).toBe('🔊'.repeat(32))
  })

  it('checks the name before uploading', async () => {
    const wrapper = await selectFile('sound.mp3')
    const nameInput = wrapper.get<HTMLInputElement>('#audioName')
    const upload = async (name: string) => {
      await nameInput.setValue(name)
      wrapper
        .findAllComponents(FormButton)
        .find(b => b.props('label') === 'アップロード')
        ?.vm.$emit('click')
      await flushPromises()
    }

    await upload('   ')
    await upload('a'.repeat(33))
    expect(apis.postSoundboard).not.toHaveBeenCalled()
    expect(toast.addErrorToast).toHaveBeenCalledTimes(2)

    await upload(` ${'🔊'.repeat(32)} `)
    expect(apis.postSoundboard).toHaveBeenCalledWith(
      expect.anything(),
      '🔊'.repeat(32),
      undefined
    )
  })

  it('can upload without the stamp chosen before', async () => {
    const wrapper = await selectFile('sound.mp3')
    const buttonOf = (label: string) =>
      wrapper
        .findAllComponents(FormButton)
        .find(b => b.props('label') === label)
    expect(buttonOf('スタンプを外す')).toBeUndefined()

    buttonOf('アイコンスタンプを選択 (任意)')?.vm.$emit('click')
    useStampPicker().selectHandler.value({ id: 'stamp' })
    await flushPromises()
    buttonOf('スタンプを外す')?.vm.$emit('click')
    await flushPromises()
    expect(buttonOf('スタンプを外す')).toBeUndefined()

    buttonOf('アップロード')?.vm.$emit('click')
    await flushPromises()
    expect(apis.postSoundboard).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      'sound',
      undefined
    )
  })

  it('lets a file of the same name be chosen again after fixing it', async () => {
    const wrapper = await selectFile('sound.mp3')
    const input = wrapper.get<HTMLInputElement>('input[type="file"]').element
    // 値が残っていると、同じ名前のファイルを選んでもブラウザは何も知らせない
    let value = 'C:\\fakepath\\sound.mp3'
    Object.defineProperty(input, 'value', {
      get: () => value,
      set: v => (value = v)
    })
    const valueWhenOpened = vi.fn()
    input.click = () => valueWhenOpened(value)

    wrapper
      .findAllComponents(FormButton)
      .find(b => b.props('label') === '音声ファイルを選択')
      ?.vm.$emit('click')

    expect(valueWhenOpened).toHaveBeenCalledExactlyOnceWith('')
  })

  it('is ready for the next file without waiting for the list', async () => {
    const wrapper = await selectFile('sound.mp3')
    apis.postSoundboard.mockResolvedValueOnce(undefined)
    apis.getSoundboardList.mockReturnValueOnce(new Promise(() => undefined))

    wrapper
      .findAllComponents(FormButton)
      .find(b => b.props('label') === 'アップロード')
      ?.vm.$emit('click')
    await flushPromises()

    expect(apis.getSoundboardList).toHaveBeenCalledTimes(2)
    expect(wrapper.find('#audioName').exists()).toBe(false)
    expect(
      wrapper
        .findAllComponents(FormButton)
        .find(b => b.props('label') === '音声ファイルを選択')
        ?.props('disabled')
    ).toBe(false)
  })

  describe('when the lists come back out of order', () => {
    /** 一覧の取得を2回始める。1回目は開いたとき、2回目はアップロードの後 */
    const loadTwice = async () => {
      const [first, second] = [0, 1].map(() => {
        const load = Promise.withResolvers<{
          data: Partial<SoundboardItem>[]
        }>()
        apis.getSoundboardList.mockReturnValueOnce(load.promise)
        return {
          finish: async (...names: string[]) => {
            load.resolve({
              data: names.map(name => ({ soundId: name, soundName: name }))
            })
            await flushPromises()
          },
          fail: async () => {
            load.reject(new Error('failed'))
            await flushPromises()
          }
        }
      })
      if (!first || !second) throw new Error('unreachable')
      const wrapper = await selectFile('sound.mp3')
      apis.postSoundboard.mockResolvedValueOnce(undefined)
      wrapper
        .findAllComponents(FormButton)
        .find(b => b.props('label') === 'アップロード')
        ?.vm.$emit('click')
      await flushPromises()
      expect(apis.getSoundboardList).toHaveBeenCalledTimes(2)
      const names = () => wrapper.findAll('li').map(li => li.text())
      return { first, second, names }
    }

    it('keeps the newer list', async () => {
      const { first, second, names } = await loadTwice()

      await second.finish('A', 'B')
      await first.finish('A')

      expect(names()).toEqual(['A', 'B'])
    })

    it('does not tell that the older one failed', async () => {
      const { first, second, names } = await loadTwice()

      await second.finish('A', 'B')
      await first.fail()

      expect(names()).toEqual(['A', 'B'])
      expect(toast.addErrorToast).not.toHaveBeenCalled()
    })

    it('tells once when both failed', async () => {
      const { first, second } = await loadTwice()

      await first.fail()
      expect(toast.addErrorToast).not.toHaveBeenCalled()
      await second.fail()

      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        'サウンド一覧の取得に失敗しました'
      )
    })

    it('shows the older one when the newer one failed', async () => {
      const { first, second, names } = await loadTwice()

      await second.fail()
      await first.finish('A')

      expect(names()).toEqual(['A'])
      expect(toast.addErrorToast).toHaveBeenCalledExactlyOnceWith(
        'サウンド一覧の取得に失敗しました'
      )
    })
  })

  it('shows which files are accepted before choosing one', () => {
    const wrapper = mount(AudioTab, { global: { plugins: [boolAttr] } })

    expect(wrapper.text()).toContain(
      '30秒以内の mp3 / wav / ogg に対応しています'
    )
  })

  it('tells which files are accepted only when the server rejects the file', async () => {
    const upload = async (status: number) => {
      const wrapper = await selectFile('sound.mp3')
      apis.postSoundboard.mockRejectedValueOnce(rejection(status))
      const button = wrapper
        .findAllComponents(FormButton)
        .find(b => b.props('label') === 'アップロード')
      button?.vm.$emit('click')
      await flushPromises()
      expect(apis.postSoundboard).toHaveBeenCalled()
      apis.postSoundboard.mockClear()
    }
    await upload(400)
    await upload(500)

    expect(toast.addErrorToast.mock.calls).toEqual([
      [
        'アップロードできない音声です (30秒以内の mp3 / wav / ogg に対応しています)'
      ],
      ['アップロードに失敗しました']
    ])
  })
})
