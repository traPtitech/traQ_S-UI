// APIに投げる検索クエリに対する実装
import type apis from '/@/lib/apis'
import {
  type InputPart,
  type Reference,
  encodeReference,
  parseInput
} from '/@/lib/references'
import { referencePlaceholder } from '/@/lib/references/projection'
import type {
  ChannelId,
  MessageId,
  UserGroupId,
  UserId
} from '/@/types/entity-ids'

import type {
  ExtractedFilter,
  FilterExtractor,
  FilterParser,
  StoreForParser
} from './parserBase'
import { MeToken } from './parserBase'
import {
  type HereToken,
  channelOrDmChannelParser,
  dateParser,
  makePrefixedFilterExtractor,
  messageParser,
  parseToFilter as parseToFilterBase,
  rawQuery,
  userOrUserGroupParser
} from './parserBase'

/** APIに投げる型 */
export type SearchMessageQuery = Parameters<typeof apis.searchMessages>

/** ソートのキー */
export type SearchMessageSortKey = SearchMessageQuery[15]

/** APIに投げる型のオブジェクト版 */
export type SearchMessageQueryObject = {
  word?: string
  after?: string
  before?: string
  in?: string
  to?: Array<string>
  from?: Array<string>
  citation?: string
  bot?: boolean
  hasUrl?: boolean
  hasAttachments?: boolean
  hasImage?: boolean
  hasVideo?: boolean
  hasAudio?: boolean
}

/** is:系のフィルターで使う */
type AttrFlagFilterKey = 'bot'

/** has:系のフィルターで使う */
type MediaFlagFilterKey = 'attachments' | 'image' | 'audio' | 'video'

/** フィルターの実装 */
export type Filter =
  | { type: 'after'; raw: string; value: Date }
  | { type: 'before'; raw: string; value: Date }
  | {
      type: 'in'
      raw: string
      kind?: 'channel' | 'dm'
      value: typeof HereToken | typeof MeToken | ChannelId
    }
  | {
      type: 'to'
      raw: string
      value: typeof MeToken | UserId | UserGroupId
      kind?: 'user' | 'group'
    }
  | {
      type: 'from'
      raw: string
      value: typeof MeToken | UserId | UserGroupId
      kind?: 'user' | 'group'
    }
  | { type: 'citation'; raw: string; value: MessageId }
  | { type: 'attrFlag'; raw: string; value: AttrFlagFilterKey; negate: boolean }
  | {
      type: 'mediaFlag'
      raw: string
      value: MediaFlagFilterKey
      negate: boolean
    }

type ReferenceFilter = Extract<Filter, { type: 'in' | 'from' | 'to' }>

export type ResolvedFilter =
  | Exclude<Filter, ReferenceFilter>
  | {
      [Type in ReferenceFilter['type']]: Omit<
        Extract<ReferenceFilter, { type: Type }>,
        'value'
      > & { value: string }
    }[ReferenceFilter['type']]

type SearchContext = {
  channel: ReturnType<StoreForParser['getCurrentChannel']>
  dmChannelId?: string
  userId?: string
  userName?: string
}

const resolveFilter = (
  filter: Filter | string,
  context: SearchContext
): ResolvedFilter | string => {
  if (typeof filter === 'string') return filter
  if (filter.type !== 'in' && filter.type !== 'from' && filter.type !== 'to')
    return filter

  if (typeof filter.value !== 'symbol')
    return { ...filter, value: filter.value }

  if (filter.type === 'in') {
    const self = filter.value === MeToken
    const value = self ? context.dmChannelId : context.channel?.id
    if (!value)
      throw new Error('検索対象のユーザーまたはチャンネルを取得できません')

    return {
      type: 'in',
      value,
      raw: self
        ? context.userName
          ? `in:@${context.userName}`
          : filter.raw
        : context.channel?.label
          ? `in:${context.channel.label}`
          : filter.raw,
      kind: self ? 'dm' : context.channel?.kind
    }
  }

  if (!context.userId)
    throw new Error('検索対象のユーザーまたはチャンネルを取得できません')

  return {
    type: filter.type,
    value: context.userId,
    raw: `${filter.type}:@!${context.userName}`,
    kind: filter.kind ?? 'user'
  }
}

const serializeFilter = (filter: ResolvedFilter | string) => {
  if (typeof filter === 'string') return filter
  if (filter.type !== 'in' && filter.type !== 'from' && filter.type !== 'to')
    return filter.raw

  return encodeReference(
    filter.type === 'in'
      ? {
          type: 'search-in',
          id: filter.value,
          raw: filter.raw,
          kind: filter.kind
        }
      : {
          type: `search-${filter.type}`,
          id: filter.value,
          raw: filter.raw,
          kind: filter.kind
        }
  )
}

export type FilterType = Filter['type']

/** フィルターを得るためのextractor */
const filterExtractors: FilterExtractor<FilterType>[] = [
  makePrefixedFilterExtractor('after', ['after:', 'since:']),
  makePrefixedFilterExtractor('before', ['before:', 'until:']),
  makePrefixedFilterExtractor('in', ['in:', '#']),
  makePrefixedFilterExtractor('to', ['to:', '@']),
  makePrefixedFilterExtractor('from', ['from:', 'by:']),
  makePrefixedFilterExtractor('citation', ['citation:', 'cite:']),
  makePrefixedFilterExtractor('attrFlag', ['is:'], ['-is:', 'not:']),
  makePrefixedFilterExtractor('mediaFlag', ['has:'], ['-has:'])
]

/** extractorの実装 */
const extractor: FilterExtractor<FilterType> = q => {
  for (const extractor of filterExtractors) {
    const result = extractor(q)
    if (typeof result === 'string') {
      continue
    }
    return result
  }
  return q
}

// フィルタの内容に依存しているparser

const attrFlagParser: FilterParser<
  FilterType,
  AttrFlagFilterKey
> = extracted => {
  switch (extracted.body) {
    case 'bot':
      return extracted.body
    default:
      return undefined
  }
}

const mediaFlagParser: FilterParser<
  FilterType,
  MediaFlagFilterKey
> = extracted => {
  switch (extracted.body) {
    case 'attachments':
    case 'image':
    case 'video':
    case 'audio':
      return extracted.body
    default:
      return undefined
  }
}

// parserの実装

const parser = async (
  store: StoreForParser,
  extracted: ExtractedFilter<FilterType>
): Promise<Filter | undefined> => {
  const type = extracted.type

  switch (type) {
    case 'after':
    case 'before': {
      const result = dateParser(extracted)
      return result
        ? { type, raw: rawQuery(extracted), value: result }
        : undefined
    }

    case 'in': {
      const result = await channelOrDmChannelParser(store, extracted)

      return result
        ? {
            type,
            raw: rawQuery(extracted),
            value: typeof result === 'symbol' ? result : result.id,
            kind: typeof result === 'symbol' ? undefined : result.kind
          }
        : undefined
    }

    case 'to':
    case 'from': {
      const result = await userOrUserGroupParser(
        store.userNameToId,
        store.userGroupNameToId,
        extracted
      )

      return result
        ? {
            type,
            raw: rawQuery(extracted),
            value: typeof result === 'symbol' ? result : result.id,
            kind: typeof result === 'symbol' ? undefined : result.kind
          }
        : undefined
    }

    case 'citation': {
      const result = messageParser(extracted)
      return result
        ? { type, raw: rawQuery(extracted), value: result }
        : undefined
    }
    case 'attrFlag': {
      const result = attrFlagParser(extracted)
      return result
        ? {
            type,
            raw: rawQuery(extracted),
            value: result,
            negate: extracted.negate
          }
        : undefined
    }
    case 'mediaFlag': {
      const result = mediaFlagParser(extracted)
      return result
        ? {
            type,
            raw: rawQuery(extracted),
            value: result,
            negate: extracted.negate
          }
        : undefined
    }
  }
}

/** extractorとparserをまとめて実装を注入したもの */
const parseQueryFragmentToFilterWithoutStore = parseToFilterBase(
  parser,
  extractor,
  q => !q.includes(':') && !q.startsWith('#') && !q.startsWith('@')
)

/** 実際のクエリに対応するオブジェクトへの変換 */
const filterOrStringToSearchMessageQuery = (
  f: ResolvedFilter | string
): SearchMessageQueryObject => {
  if (typeof f === 'string') {
    return { word: f }
  }

  switch (f.type) {
    case 'after':
    case 'before':
      return {
        [f.type]: f.value.toISOString()
      }
    case 'in': {
      return { in: f.value }
    }
    case 'to':
    case 'from': {
      const ids = [f.value]
      return f.type === 'from' ? { from: ids } : { to: ids }
    }

    case 'citation':
      return { [f.type]: f.value }
    case 'attrFlag':
      return { [f.value]: !f.negate }
    case 'mediaFlag':
      return {
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        [`has${f.value[0]!.toUpperCase() + f.value.slice(1)}`]: !f.negate
      }
  }
}

const isEscapableInQuote = (char: string | undefined) =>
  char === '"' || char === '\\'

const findClosingQuote = (query: string, start: number) => {
  for (let index = start; index < query.length; index += 1) {
    if (query[index] === '"') return index
    if (query[index] === '\\' && isEscapableInQuote(query[index + 1])) {
      index += 1
    }
  }

  return -1
}

type QueryFragment =
  { text: string; hasQuotedText: boolean } | { reference: Reference }

const splitQueryForFilters = (parts: readonly InputPart[]) => {
  const references = new Map<number, Reference>()
  let query = ''

  for (const part of parts) {
    if (part.type === 'reference') {
      references.set(query.length, part.reference)
      query += referencePlaceholder
    } else {
      query += part.text
    }
  }

  const fragments: QueryFragment[] = []
  let start = 0
  let hasQuotedText = false

  const finishFragment = (end: number) => {
    if (start < end) {
      const text = query
        .slice(start, end)
        .replaceAll(
          referencePlaceholder,
          (placeholder, offset: number) =>
            references.get(start + offset)?.raw ?? placeholder
        )

      fragments.push({ text, hasQuotedText })
    }

    hasQuotedText = false
  }

  for (let index = 0; index < query.length; index += 1) {
    const char = query[index]
    const reference = references.get(index)

    if (reference) {
      finishFragment(index)
      fragments.push({ reference })
      start = index + 1
    } else if (char === '\\' && isEscapableInQuote(query[index + 1])) {
      index += 1
    } else if (char === ' ') {
      finishFragment(index)
      start = index + 1
    } else if (char === '"') {
      const end = findClosingQuote(query, index + 1)

      if (end > index + 1) {
        hasQuotedText = true
        index = end
      } else {
        // 空の引用と片方だけの引用符は検索語の区切りにする
        finishFragment(index)
        if (end !== -1) index = end
        start = index + 1
      }
    }
  }

  finishFragment(query.length)
  return fragments
}

export type ResolvedSearchQuery = {
  serializedQuery: string
  queryObject: SearchMessageQueryObject
}

/** クエリ中の参照を確定し、保存用表現と API 条件をまとめる。 */
export const createQueryParser = (store: StoreForParser) => {
  const parseQueryFragmentToFilter =
    parseQueryFragmentToFilterWithoutStore(store)

  return async (query: string): Promise<ResolvedSearchQuery> => {
    const context: SearchContext = {
      channel: store.getCurrentChannel(),
      dmChannelId: store.getMyDmChannelId(),
      userId: store.getMyUserId(),
      userName: store.getMyUserName()
    }

    const fragments = splitQueryForFilters(parseInput(query, 'search'))
    const parsedFragments = await Promise.all(
      fragments.map(async (fragment): Promise<string | Filter> => {
        if ('text' in fragment) {
          return fragment.hasQuotedText
            ? fragment.text
            : parseQueryFragmentToFilter(fragment.text)
        }

        const { reference } = fragment
        const base = { value: reference.id, raw: reference.raw }

        switch (reference.type) {
          case 'search-in':
            return { ...base, type: 'in', kind: reference.kind }
          case 'search-from':
            return { ...base, type: 'from', kind: reference.kind }
          case 'search-to':
            return { ...base, type: 'to', kind: reference.kind }
          default:
            return ''
        }
      })
    )

    const resolved = parsedFragments.map(fragment =>
      resolveFilter(fragment, context)
    )
    const serializedQuery = resolved.map(serializeFilter).join(' ')
    const queryObject = resolved
      .map(filterOrStringToSearchMessageQuery)
      .reduce(mergeSearchMessageQueryObject, emptySearchMessageQueryObject)

    return { serializedQuery, queryObject }
  }
}

// util

export const toSearchMessageParam = (
  obj: SearchMessageQueryObject,
  options?: Partial<{
    limit: number
    offset: number
    sort: SearchMessageSortKey
  }>
): SearchMessageQuery => [
  obj.word,
  obj.after,
  obj.before,
  obj.in,
  obj.to,
  obj.from,
  obj.citation,
  obj.bot,
  obj.hasUrl,
  obj.hasAttachments,
  obj.hasImage,
  obj.hasVideo,
  obj.hasAudio,
  options?.limit,
  options?.offset,
  options?.sort
]

const emptySearchMessageQueryObject: SearchMessageQueryObject = {
  word: undefined,
  after: undefined,
  before: undefined,
  in: undefined,
  to: undefined,
  from: undefined,
  citation: undefined,
  bot: undefined,
  hasUrl: undefined,
  hasAttachments: undefined,
  hasImage: undefined,
  hasVideo: undefined,
  hasAudio: undefined
}

const mergeSearchMessageQueryObject = (
  q1: SearchMessageQueryObject,
  q2: SearchMessageQueryObject
): SearchMessageQueryObject => ({
  word: [q1.word, q2.word].filter(v => v).join(' '),
  after: q1.after ?? q2.after,
  before: q1.before ?? q2.before,
  in: q1.in ?? q2.in,
  to: q1.to ?? q2.to,
  from: q1.from ?? q2.from,
  citation: q1.citation ?? q2.citation,
  bot: q1.bot ?? q2.bot,
  hasUrl: q1.hasUrl ?? q2.hasUrl,
  hasAttachments: q1.hasAttachments ?? q2.hasAttachments,
  hasImage: q1.hasImage ?? q2.hasImage,
  hasVideo: q1.hasVideo ?? q2.hasVideo,
  hasAudio: q1.hasAudio ?? q2.hasAudio
})
