import type { Message } from '@traptitech/traq'

import type { DeepReadonly, Ref } from 'vue'
import { computed, onScopeDispose, ref, watch } from 'vue'

import { isAxiosError } from 'axios'

import apis from '/@/lib/apis'
import { compareDateString } from '/@/lib/basic/date'
import {
  type SearchMessageSortKey,
  toSearchMessageParam
} from '/@/lib/searchMessage/queryParser'
import { useCommandPalette } from '/@/store/app/commandPalette'
import { useMessagesStore } from '/@/store/entities/messages'

const noCurrentChannelError =
  'in:here はチャンネルやスレッドを開いた状態で使用してください'
const searchTargetError =
  '検索対象のチャンネルまたはスレッドが存在しないか、閲覧できません'
const searchRequestError = '検索に失敗しました。もう一度やり直してください'

const useSortMessages = (
  messages: Ref<DeepReadonly<Message[]>>,
  currentSortKey: Ref<SearchMessageSortKey>
) => {
  const sortedMessages = computed(() => {
    switch (currentSortKey.value) {
      case '-createdAt':
        return [...messages.value].sort((m1, m2) =>
          compareDateString(m1.createdAt, m2.createdAt)
        )
      case 'updatedAt':
        return [...messages.value].sort((m1, m2) =>
          compareDateString(m1.updatedAt, m2.updatedAt, true)
        )
      case '-updatedAt':
        return [...messages.value].sort((m1, m2) =>
          compareDateString(m1.updatedAt, m2.updatedAt)
        )
      default:
        return [...messages.value].sort((m1, m2) =>
          compareDateString(m1.createdAt, m2.createdAt, true)
        )
    }
  })
  return { sortedMessages }
}

const useSearchMessages = () => {
  const limit = 20
  const {
    searchRequest,
    submissionStatus,
    searchState,
    setSearchResult,
    setSearchPage,
    setSearchSort
  } = useCommandPalette()
  const { extendMessagesMap } = useMessagesStore()

  const currentSortKey = computed({
    get: () => searchState.value.currentSortKey,
    set: setSearchSort
  })
  const currentPage = computed(() => searchState.value.currentPage)
  const searchResult = computed(() => searchState.value.searchResult)
  const { sortedMessages } = useSortMessages(searchResult, currentSortKey)
  const pageCount = computed(() =>
    Math.ceil(searchState.value.totalCount / limit)
  )
  const jumpToPage = (page: number) => {
    if (pageCount.value)
      setSearchPage(Math.max(0, Math.min(page, pageCount.value - 1)))
  }

  const fetching = ref(false)
  const apiError = ref<string>()
  let active = true
  onScopeDispose(() => {
    active = false
  })

  watch(
    searchRequest,
    async request => {
      apiError.value = undefined
      fetching.value = !!request && !searchState.value.executed
      if (!request || !fetching.value) return

      const isCurrent = () => active && request === searchRequest.value
      try {
        const {
          data: { hits, totalHits }
        } = await apis.searchMessages(
          ...toSearchMessageParam(request.query, {
            limit,
            offset: request.page * limit,
            sort: request.sort
          })
        )
        if (!isCurrent()) return

        const lastPage = Math.max(0, Math.ceil(totalHits / limit) - 1)
        if (totalHits > 0 && request.page > lastPage) {
          setSearchPage(lastPage)
          return
        }

        if (setSearchResult(request, hits, totalHits)) {
          extendMessagesMap(hits)
        }
      } catch (error) {
        if (!isCurrent()) return
        apiError.value =
          request.query.in &&
          isAxiosError(error) &&
          error.response?.status === 403
            ? searchTargetError
            : searchRequestError
      } finally {
        if (isCurrent()) fetching.value = false
      }
    },
    { immediate: true }
  )

  const fetchingSearchResult = computed(
    () => submissionStatus.value === 'parsing' || fetching.value
  )
  const searchError = computed(() => {
    if (submissionStatus.value === 'no-current-channel') {
      return noCurrentChannelError
    }
    if (submissionStatus.value === 'error') return searchRequestError
    return apiError.value
  })

  return {
    searchRequest,
    currentPage,
    currentSortKey,
    searchResult: sortedMessages,
    pageCount,
    jumpToPage,
    fetchingSearchResult,
    searchError
  }
}

export default useSearchMessages
