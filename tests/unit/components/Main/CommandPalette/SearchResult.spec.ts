import type { Message, MessageSearchResult } from '@traptitech/traq'

import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { AxiosResponse } from 'axios'
import { AxiosHeaders } from 'axios'
import type { Pinia } from 'pinia'
import { createPinia, setActivePinia } from 'pinia'

import SearchResult from '/@/components/Main/CommandPalette/SearchResult.vue'
import apis from '/@/lib/apis'
import { useCommandPalette } from '/@/store/app/commandPalette'

vi.mock('/@/lib/apis', () => ({
  default: { searchMessages: vi.fn() }
}))
const {
  userNameToId,
  channelPathToId,
  getCurrentChannelId,
  getCurrentChannelPathOrUserName
} = vi.hoisted(() => ({
  userNameToId: vi.fn<(name: string) => Promise<string | undefined>>(),
  channelPathToId: vi.fn<(path: string) => string | undefined>(),
  getCurrentChannelId: vi.fn<() => string | undefined>(),
  getCurrentChannelPathOrUserName: vi.fn<() => string | undefined>()
}))
vi.mock('/@/composables/searchMessage/useQueryParser', async () => {
  const { createQueryParser } = await import('/@/lib/searchMessage/queryParser')
  const unresolved = () => undefined
  const parseQuery = createQueryParser({
    channelPathToId,
    userNameToDmChannelId: unresolved,
    userNameToId,
    userGroupNameToId: unresolved,
    getCurrentChannelId,
    getCurrentChannelPathOrUserName,
    getMyDmChannelId: unresolved,
    getMyUserId: unresolved,
    getMyUserName: unresolved
  })
  return { default: () => ({ parseQuery }) }
})
vi.mock('/@/composables/storage/useIndexedDbValue', async () => {
  const { reactive } = await import('vue')
  return { default: () => [reactive({ searchHistories: [] })] }
})
vi.mock('/@/store/entities/messages', () => ({
  useMessagesStore: () => ({ extendMessagesMap: vi.fn() })
}))
vi.mock('/@/composables/useOpenLink', () => ({
  useOpenLink: () => ({ openLink: vi.fn() })
}))
vi.mock('/@/router', () => ({ constructMessagesPath: vi.fn() }))
vi.mock(
  '/@/components/Main/CommandPalette/SearchResultMessageElement.vue',
  () => ({
    default: {
      props: ['message'],
      template: '<div>{{ message.content }}</div>'
    }
  })
)
vi.mock('/@/components/UI/PopupSelector.vue', () => ({
  default: { template: '<div />' }
}))
vi.mock('/@/components/UI/AIcon.vue', () => ({
  default: { template: '<i />' }
}))

const threadId = '10000000-0000-4000-8000-000000000001'
const searchMessages = vi.mocked(apis.searchMessages)
let pinia: Pinia

enableAutoUnmount(afterEach)

beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  useCommandPalette(pinia)
  searchMessages.mockReset()
  userNameToId.mockReset().mockResolvedValue('alice-id')
  channelPathToId.mockReset()
  getCurrentChannelId.mockReset()
  getCurrentChannelPathOrUserName.mockReset()
})

const mountResults = () => mount(SearchResult, { global: { plugins: [pinia] } })

const submit = async (input: string) => {
  const { currentInput, submitSearch } = useCommandPalette()
  currentInput.value = input
  await submitSearch()
}

const response = (content: string): AxiosResponse<MessageSearchResult> => {
  const message: Message = {
    id: content,
    content,
    userId: 'user-id',
    channelId: threadId,
    createdAt: '2026-12-03T00:00:00Z',
    updatedAt: '2026-12-03T00:00:00Z',
    pinned: false,
    stamps: [],
    threadId: null
  }
  return {
    data: { hits: [message], totalHits: 40 },
    status: 200,
    statusText: 'OK',
    headers: {},
    config: { headers: new AxiosHeaders() }
  }
}

it('shows a hint for in:here without a current channel and accepts a corrected search', async () => {
  const input = 'in:here  needle'
  const results = mountResults()
  const { currentInput, searchHistories } = useCommandPalette()
  await submit(input)
  await flushPromises()

  expect(results.get('[role="alert"]').text()).toBe(
    'in:here はチャンネルやスレッドを開いた状態で使用してください'
  )
  expect(currentInput.value).toBe(input)
  expect(searchHistories.value).toEqual([])
  expect(searchMessages).not.toHaveBeenCalled()

  searchMessages.mockResolvedValueOnce(response('thread result'))
  await submit(`in:#${threadId} needle`)
  await flushPromises()

  expect(results.find('[role="alert"]').exists()).toBe(false)
  expect(results.text()).toContain('thread result')
  expect(searchMessages).toHaveBeenCalledOnce()
  expect(searchMessages.mock.calls[0]?.[3]).toBe(threadId)
})

it.each([
  [403, '検索対象のチャンネルまたはスレッドが存在しないか、閲覧できません'],
  [503, '検索に失敗しました。もう一度やり直してください']
])(
  'keeps the UUID scope when the search API responds with %s',
  async (status, text) => {
    searchMessages.mockRejectedValueOnce({
      isAxiosError: true,
      response: { status }
    })
    await submit(`in:#${threadId} needle`)
    const results = mountResults()
    await flushPromises()

    expect(results.get('[role="alert"]').text()).toBe(text)
    expect(searchMessages).toHaveBeenCalledOnce()
    expect(searchMessages.mock.calls[0]?.[3]).toBe(threadId)
  }
)

it('refetches the requested page after closing during a pending search', async () => {
  const pending = Promise.withResolvers<AxiosResponse<MessageSearchResult>>()
  searchMessages
    .mockResolvedValueOnce(response('first page'))
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(response('second page'))

  await submit(`in:${threadId} needle`)
  const first = mountResults()
  await flushPromises()
  expect(first.text()).toContain('first page')
  const { currentInput, searchHistories } = useCommandPalette()
  expect(currentInput.value).toBe(`in:#${threadId} needle`)
  expect(searchHistories.value).toEqual([`in:#${threadId} needle`])

  await first.get('[data-direction="next"]').trigger('click')
  await flushPromises()
  expect(searchMessages).toHaveBeenCalledTimes(2)
  first.unmount()
  pending.resolve(response('discarded page'))
  await flushPromises()
  const reopened = mountResults()
  await flushPromises()

  expect(reopened.text()).toContain('2 / 2 ページ')
  expect(reopened.text()).toContain('second page')
  expect(reopened.text()).not.toContain('first page')
  expect(searchMessages.mock.calls.map(call => [call[3], call[14]])).toEqual([
    [threadId, 0],
    [threadId, 20],
    [threadId, 20]
  ])
})

it('starts a new scoped search with an empty result state', async () => {
  searchMessages.mockResolvedValueOnce(response('previous result'))
  await submit(`in:#${threadId} needle`)
  const results = mountResults()
  await flushPromises()
  expect(results.text()).toContain('previous result')
  results.unmount()

  const palette = useCommandPalette()
  palette.openCommandPalette('search')
  expect(palette.searchState.value.executed).toBe(true)

  const otherThreadId = '10000000-0000-4000-8000-000000000002'
  palette.openCommandPalette('search', {
    initialInput: `in:#${otherThreadId} `,
    resetSearch: true
  })
  expect(palette.currentInput.value).toBe(`in:#${otherThreadId} `)
  expect(palette.searchRequest.value).toBeUndefined()
  expect(palette.searchState.value.searchResult).toEqual([])
  expect(palette.searchState.value.currentPage).toBe(0)
  expect(searchMessages).toHaveBeenCalledOnce()
})

it('uses the new query when parsing finishes with the palette closed', async () => {
  searchMessages
    .mockResolvedValueOnce(response('old result'))
    .mockResolvedValueOnce(response('new result'))
  await submit('old')
  const first = mountResults()
  await flushPromises()
  expect(first.text()).toContain('old result')

  const user = Promise.withResolvers<string>()
  userNameToId.mockReturnValueOnce(user.promise)
  const submission = submit(`in:#${threadId} from:alice new`)
  first.unmount()
  user.resolve('alice-id')
  await submission
  expect(searchMessages).toHaveBeenCalledOnce()
  const reopened = mountResults()
  await flushPromises()
  expect(reopened.text()).toContain('new result')
  expect(reopened.text()).not.toContain('old result')
  expect(searchMessages.mock.calls[1]?.[3]).toBe(threadId)
})

it('uses the last submission even when the same in:here input was used in both views', async () => {
  const first = Promise.withResolvers<string>()
  const second = Promise.withResolvers<string>()
  const otherId = '10000000-0000-4000-8000-000000000002'
  userNameToId
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  getCurrentChannelId.mockReturnValue(threadId)
  getCurrentChannelPathOrUserName.mockReturnValue(`#${threadId}`)
  const previous = submit('in:here from:alice')
  getCurrentChannelId.mockReturnValue(otherId)
  getCurrentChannelPathOrUserName.mockReturnValue(`#${otherId}`)
  const latest = submit('in:here from:alice')
  const results = mountResults()

  first.resolve('alice-id')
  await previous
  expect(searchMessages).not.toHaveBeenCalled()
  searchMessages.mockResolvedValueOnce(response('the latest result'))
  second.resolve('alice-id')
  await latest
  await flushPromises()
  expect(results.text()).toContain('the latest result')
  expect(searchMessages).toHaveBeenCalledOnce()
  expect(searchMessages.mock.calls[0]?.[3]).toBe(otherId)
})

it('uses the resolved channel ID when the channel is renamed during parsing', async () => {
  const user = Promise.withResolvers<string>()
  userNameToId.mockReturnValueOnce(user.promise)
  getCurrentChannelId.mockReturnValue(threadId)
  getCurrentChannelPathOrUserName.mockReturnValue('#old-channel')
  const submission = submit('in:here from:alice')
  getCurrentChannelPathOrUserName.mockReturnValue('#renamed-channel')
  user.resolve('alice-id')
  await submission
  searchMessages.mockResolvedValueOnce(response('filtered result'))
  const results = mountResults()
  await flushPromises()
  expect(results.text()).toContain('filtered result')
  expect(searchMessages.mock.calls[0]?.[3]).toBe(threadId)
  expect(channelPathToId).not.toHaveBeenCalled()
})

it('displays a parsing error without showing an earlier result or issuing a search', async () => {
  searchMessages.mockResolvedValueOnce(response('old result'))
  await submit('old')
  const results = mountResults()
  await flushPromises()
  userNameToId.mockRejectedValueOnce(new Error('offline'))
  await submit('from:alice')
  await flushPromises()
  expect(results.get('[role="alert"]').text()).toBe(
    '検索に失敗しました。もう一度やり直してください'
  )
  expect(results.text()).not.toContain('old result')
  expect(searchMessages).toHaveBeenCalledOnce()
})

it('repeats the current page for an unchanged submission', async () => {
  searchMessages
    .mockResolvedValueOnce(response('page one'))
    .mockResolvedValueOnce(response('page two'))
    .mockResolvedValueOnce(response('reloaded page two'))
  await submit(`in:#${threadId} needle`)
  const results = mountResults()
  await flushPromises()
  await results.get('[data-direction="next"]').trigger('click')
  await flushPromises()
  await submit(`in:#${threadId} needle`)
  await flushPromises()
  expect(results.text()).toContain('reloaded page two')
  expect(searchMessages.mock.calls.map(call => call[14])).toEqual([0, 20, 20])
})

const resubmitThirdPage = async (totalHits: number) => {
  const initial = response('initial result')
  initial.data.totalHits = 60
  const empty = response('empty')
  empty.data = { hits: [], totalHits }
  searchMessages
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce(initial)
    .mockResolvedValueOnce(empty)

  await submit('needle')
  const results = mountResults()
  await flushPromises()
  for (let i = 0; i < 2; i++) {
    await results.get('[data-direction="next"]').trigger('click')
    await flushPromises()
  }
  expect(results.text()).toContain('3 / 3 ページ')

  await submit('needle')
  await flushPromises()
  return results
}

it('keeps loading until the last remaining page is fetched after resubmission', async () => {
  const pending = Promise.withResolvers<AxiosResponse<MessageSearchResult>>()
  searchMessages.mockReturnValue(pending.promise)

  const results = await resubmitThirdPage(40)

  expect(results.text()).not.toContain('見つかりませんでした')
  expect(useCommandPalette().searchState.value.executed).toBe(false)
  expect(searchMessages.mock.calls.map(call => call[14])).toEqual([
    0, 20, 40, 40, 20
  ])

  pending.resolve(response('updated page two'))
  await flushPromises()

  expect(results.text()).toContain('updated page two')
  expect(results.text()).toContain('2 / 2 ページ')
  expect(
    results.get('[data-direction="previous"]').attributes('aria-hidden')
  ).toBe('false')
  expect(results.get('[data-direction="next"]').attributes('aria-hidden')).toBe(
    'true'
  )
})

it('shows no results without retrying when all hits disappear', async () => {
  const results = await resubmitThirdPage(0)

  expect(results.text()).toContain('見つかりませんでした')
  expect(searchMessages).toHaveBeenCalledTimes(4)
})

it('ignores the clamped page if a new search has finished', async () => {
  const pending = Promise.withResolvers<AxiosResponse<MessageSearchResult>>()
  searchMessages.mockReturnValue(pending.promise)
  const results = await resubmitThirdPage(40)

  searchMessages.mockResolvedValueOnce(response('new result'))
  await submit('other')
  await flushPromises()
  pending.resolve(response('stale result'))
  await flushPromises()

  expect(results.text()).toContain('new result')
  expect(results.text()).not.toContain('stale result')
  expect(results.text()).toContain('1 / 2 ページ')
})

it('shows an error if fetching the clamped page fails', async () => {
  searchMessages.mockRejectedValue(new Error('offline'))

  const results = await resubmitThirdPage(40)

  expect(results.get('[role="alert"]').text()).toBe(
    '検索に失敗しました。もう一度やり直してください'
  )
})

it('rejects a search response that no longer matches the selected sort', async () => {
  const previous = Promise.withResolvers<AxiosResponse<MessageSearchResult>>()
  searchMessages
    .mockReturnValueOnce(previous.promise)
    .mockResolvedValueOnce(response('result for the current sort'))
  await submit(`in:#${threadId} needle`)
  const results = mountResults()
  useCommandPalette().setSearchSort('-createdAt')
  await flushPromises()
  previous.resolve(response('result for the previous sort'))
  await flushPromises()
  expect(results.text()).toContain('result for the current sort')
  expect(results.text()).not.toContain('result for the previous sort')
  expect(searchMessages.mock.calls.map(call => call[15])).toEqual([
    'createdAt',
    '-createdAt'
  ])
})
