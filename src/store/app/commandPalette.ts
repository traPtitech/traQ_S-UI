import type { Message } from '@traptitech/traq'

import { computed, ref, shallowRef, toRefs } from 'vue'

import { dequal } from 'dequal'
import { promisifyRequest } from 'idb-keyval'
import { acceptHMRUpdate, defineStore } from 'pinia'

import useQueryParser from '/@/composables/searchMessage/useQueryParser'
import useIndexedDbValue from '/@/composables/storage/useIndexedDbValue'
import { isObjectAndHasKey } from '/@/lib/basic/object'
import type {
  SearchMessageQueryObject,
  SearchMessageSortKey
} from '/@/lib/searchMessage/queryParser'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { getVuexData } from '/@/store/utils/migrateFromVuex'

type CommandPaletteMode = 'command' | 'search'
type SearchSubmissionStatus =
  'idle' | 'parsing' | 'ready' | 'no-current-channel' | 'error'

export type SearchRequest = {
  query: SearchMessageQueryObject
  sort: SearchMessageSortKey
  page: number
}

type SearchState = {
  /**
   * 現在のページの検索結果を取得できたかどうか
   */
  executed: boolean

  /**
   * 検索結果
   */
  searchResult: Message[]

  /**
   * 項目の総数
   */
  totalCount: number

  /**
   * 現在表示しているページ、0-indexed
   */
  currentPage: number

  /**
   * 現在のソートキー
   */
  currentSortKey: SearchMessageSortKey
}

type IndexedDBState = {
  /** 検索履歴 新しい順に並ぶ */
  searchHistories: string[]
}

export type CommandPaletteFocusTarget = 'input' | 'palette'

type OpenCommandPaletteOptions = {
  initialInput?: string
  focusTarget?: CommandPaletteFocusTarget
  resetSearch?: boolean
}

type CommandPalettePresentation = {
  mode: CommandPaletteMode
  focusTarget: CommandPaletteFocusTarget
}

const useCommandPalettePinia = defineStore('app/commandPalette', () => {
  const { parseQuery } = useQueryParser()

  /** パレットの表示状態とフォーカス先 */
  const presentation = ref<CommandPalettePresentation>()

  const submissionStatus = ref<SearchSubmissionStatus>('idle')
  const settledQuery = shallowRef<SearchMessageQueryObject>()
  let latestSubmission = 0

  /** 現在入力中の文字列 */
  const currentInput = ref('')

  /** スクロール位置 */
  const currentScrollTop = ref(0)

  /** 検索の状態 */
  const searchState = ref<SearchState>({
    executed: false,
    totalCount: 0,
    searchResult: [],
    currentPage: 0,
    currentSortKey: 'createdAt'
  })
  const searchRequest = computed<SearchRequest | undefined>(() => {
    if (submissionStatus.value !== 'ready' || !settledQuery.value) return
    return {
      query: settledQuery.value,
      sort: searchState.value.currentSortKey,
      page: searchState.value.currentPage
    }
  })

  const initialValue: IndexedDBState = { searchHistories: [] }
  const [state] = useIndexedDbValue(
    'store/app/commandPalette',
    1,
    {
      // migrate from vuex
      1: async getStore => {
        const vuexStore = await getVuexData()
        if (!vuexStore) return
        if (!isObjectAndHasKey(vuexStore, 'app')) return
        if (!isObjectAndHasKey(vuexStore.app, 'messageSearchHistories')) return
        if (!(vuexStore.app.messageSearchHistories instanceof Array)) return
        const addReq = getStore().add(
          vuexStore.app.messageSearchHistories,
          'key'
        )
        await promisifyRequest(addReq)
      }
    },
    initialValue
  )

  const openCommandPalette = (
    newMode: CommandPaletteMode,
    options?: OpenCommandPaletteOptions
  ) => {
    if (options?.resetSearch) {
      clearSearch()
    }
    if (options?.initialInput !== undefined) {
      currentInput.value = options.initialInput
    }
    presentation.value = {
      mode: newMode,
      focusTarget: options?.focusTarget ?? 'input'
    }
  }
  const closeCommandPalette = () => {
    presentation.value = undefined
  }

  const isCommandPaletteShown = computed(
    () => presentation.value?.mode !== undefined
  )

  const submitSearch = async () => {
    const input = currentInput.value
    if (!input.trim()) {
      clearSearch()
      return
    }
    const submission = ++latestSubmission
    submissionStatus.value = 'parsing'
    clearResults()
    try {
      const parsed = await parseQuery(input)
      if (submission !== latestSubmission) return
      if (!parsed) {
        submissionStatus.value = 'no-current-channel'
        return
      }

      const { normalizedQuery, queryObject } = parsed
      if (currentInput.value === input) currentInput.value = normalizedQuery
      if (!dequal(settledQuery.value, queryObject)) resetPage()
      settledQuery.value = queryObject
      addSearchHistory(normalizedQuery)
      submissionStatus.value = 'ready'
    } catch {
      if (submission === latestSubmission) submissionStatus.value = 'error'
    }
  }

  const addSearchHistory = (newHistory: string) => {
    removeSearchHistory(newHistory)
    state.searchHistories.unshift(newHistory)
    if (state.searchHistories.length > 5) {
      state.searchHistories.pop()
    }
  }
  const removeSearchHistory = (oldHistory: string) => {
    const index = state.searchHistories.indexOf(oldHistory)
    if (index !== -1) {
      state.searchHistories.splice(index, 1)
    }
  }

  const setSearchResult = (
    request: SearchRequest,
    messages: Message[],
    totalCount: number
  ) => {
    if (request !== searchRequest.value) return false
    searchState.value.executed = true
    searchState.value.searchResult = messages
    searchState.value.totalCount = totalCount
    return true
  }

  const clearResults = () => {
    searchState.value.executed = false
    searchState.value.searchResult = []
    searchState.value.totalCount = 0
  }

  const resetPage = () => {
    searchState.value.currentPage = 0
    currentScrollTop.value = 0
  }

  const clearSearch = () => {
    latestSubmission++
    submissionStatus.value = 'idle'
    settledQuery.value = undefined
    clearResults()
    resetPage()
  }

  const setSearchSort = (sort: SearchMessageSortKey) => {
    if (sort === searchState.value.currentSortKey) return
    searchState.value.currentSortKey = sort
    clearResults()
    resetPage()
  }

  const setSearchPage = (page: number) => {
    if (page === searchState.value.currentPage) return
    searchState.value.currentPage = page
    clearResults()
    currentScrollTop.value = 0
  }

  return {
    ...toRefs(state),
    presentation,
    submissionStatus,
    searchRequest,
    currentInput,
    currentScrollTop,
    searchState,
    isCommandPaletteShown,
    submitSearch,
    removeSearchHistory,
    openCommandPalette,
    closeCommandPalette,
    setSearchResult,
    setSearchSort,
    setSearchPage
  }
})

export const useCommandPalette = convertToRefsStore(useCommandPalettePinia)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useCommandPalettePinia, import.meta.hot)
  )
}
