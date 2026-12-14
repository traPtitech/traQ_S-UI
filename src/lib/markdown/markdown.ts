import type { NodeVariant } from '@traq-flavored-markdown/profile-traq/nodes'
import type {
  HtmlRendererOptions,
  MessageRenderer,
  MessageViewRenderer,
  RenderedMessage
} from '@traq-flavored-markdown/profile-traq/renderer'
import type {
  Extractor,
  ReferenceKind
} from '@traq-flavored-markdown/runtime-traq/processing'
import type { DocumentBuilder, Parser } from '@traq-flavored-markdown/sdk'

import useChannelPath from '/@/composables/useChannelPath'
import { buildFilePath, embeddingOrigin } from '/@/lib/apis'
import { useMeStore } from '/@/store/domain/me'
import { useChannelsStore } from '/@/store/entities/channels'
import { useGroupsStore } from '/@/store/entities/groups'
import { useStampsStore } from '/@/store/entities/stamps'
import { useUsersStore } from '/@/store/entities/users'

import type { MarkdownRenderResult } from './types'

const presentation: HtmlRendererOptions = {
  references: {
    resolve(reference) {
      const { detail } = useMeStore()
      switch (reference.type) {
        case 'channel': {
          const { channelIdToLink } = useChannelPath()
          return { href: `${embeddingOrigin}${channelIdToLink(reference.id)}` }
        }
        case 'user':
          return {
            href: `${embeddingOrigin}/users/${encodeURIComponent(reference.id)}`,
            highlight: reference.id === detail.value?.id
          }
        case 'group': {
          const { userGroupsMap } = useGroupsStore()
          return {
            href: `${embeddingOrigin}/groups/${encodeURIComponent(reference.id)}`,
            highlight: userGroupsMap.value
              .get(reference.id)
              ?.members.some(member => member.id === detail.value?.id)
          }
        }
      }
    }
  },
  stamps: {
    resolve(stamp) {
      const fileId =
        stamp.type === 'normal'
          ? useStampsStore().getStampByName(stamp.name)?.fileId
          : useUsersStore().findUserByName(stamp.name)?.iconFileId
      return fileId
        ? {
            url: buildFilePath(fileId),
            title: stamp.type === 'user' ? `@${stamp.name}` : stamp.name
          }
        : undefined
    }
  }
}

let parser: Parser<NodeVariant>
let extractor: Extractor
let renderer: MessageRenderer
let loading: Promise<void> | undefined
let initialization: Promise<void> | undefined
let isReady = false

const toRenderResult = (result: RenderedMessage): MarkdownRenderResult => ({
  rawText: result.rawText,
  embeddings: result.cards,
  renderedText: result.html.replace(
    /<(p|h[1-6]|li|th|td)(?=[\s>])/g,
    '<$1 dir="auto"'
  )
})

const fallbackRender = (text: string): MarkdownRenderResult => ({
  rawText: text,
  renderedText: text
    .replace(/[&<>"']/g, character => `&#${character.charCodeAt(0)};`)
    .replace(/\r?\n/g, '<br>'),
  embeddings: []
})

const withFallback = async <T>(
  fallback: T,
  action: () => Promise<T>
): Promise<T> => {
  try {
    return await action()
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Markdown の処理に失敗しました', error)
    return fallback
  }
}

const loadMarkdown = () =>
  (loading ??= (async () => {
    const {
      createMessageRenderer,
      loadMarkdownRuntime,
      v1,
      withDefaultAdapters
    } = await import('./runtime')

    const runtime = await loadMarkdownRuntime()

    parser = runtime.createParser(v1)
    extractor = runtime.createExtractor({
      origin: embeddingOrigin
    })
    renderer = createMessageRenderer({
      ...withDefaultAdapters(presentation),
      origin: embeddingOrigin
    })
  })().catch(error => {
    loading = undefined
    throw error
  }))

const waitForMarkdownReady = () =>
  (initialization ??= (async () => {
    const { usersMapInitialFetchPromise } = useUsersStore()
    const { userGroupsMapInitialFetchPromise } = useGroupsStore()
    const { bothChannelsMapInitialFetchPromise } = useChannelsStore()
    const { stampsMapInitialFetchPromise } = useStampsStore()

    await Promise.all([
      usersMapInitialFetchPromise,
      userGroupsMapInitialFetchPromise,
      bothChannelsMapInitialFetchPromise,
      stampsMapInitialFetchPromise,
      loadMarkdown()
    ])

    isReady = true
  })().catch(error => {
    initialization = undefined
    throw error
  }))

export const parse = async (text: string) => {
  await waitForMarkdownReady()

  return parser.parse(text)
}

const renderView = (
  document: DocumentBuilder<NodeVariant>,
  view: MessageViewRenderer
) => {
  const rendered = view.render(document)
  return toRenderResult(document.collect().get(rendered))
}

export const render = (text: string) =>
  withFallback(fallbackRender(text), async () => {
    const document = await parse(text)
    return renderView(document, renderer.standard)
  })

const renderCondensedNow = (text: string) =>
  renderView(parser.parse(text), renderer.condensed)

export const renderCondensedIfReady = (text: string) => {
  if (!isReady) return

  try {
    return renderCondensedNow(text)
  } catch {
    // Let the asynchronous path handle rendering errors and return a fallback.
    return undefined
  }
}

export const renderCondensed = (text: string) =>
  withFallback(fallbackRender(text), async () => {
    await waitForMarkdownReady()

    return renderCondensedNow(text)
  })

export const renderInline = renderCondensed

export const endsWithEmbeddedLink = (text: string) =>
  withFallback(false, async () => {
    await waitForMarkdownReady()

    const { endsWithResourceCard } = await import('./runtime')

    const document = parser.parse(text)
    const endsWithCard = document.project(ast =>
      endsWithResourceCard(ast, embeddingOrigin)
    )

    return document.collect().get(endsWithCard)
  })

const extractMarkdown = async (text: string) => {
  await loadMarkdown()

  const document = parser.parse(text)
  const extraction = extractor.extract(document)
  return document.collect().get(extraction)
}

export const embedInternalLinks = (
  text: string,
  resolve: (kind: ReferenceKind, name: string) => string | undefined
) =>
  withFallback(text, async () => {
    const result = await extractMarkdown(text)
    const { embedReferences } = await import('./runtime')

    return embedReferences(text, result.referenceEmbedding, resolve)
  })

export const unembedInternalLinks = (text: string) =>
  withFallback(text, async () => {
    const result = await extractMarkdown(text)

    return result.referenceEmbedding.unembeddedText
  })

export const detectMentionOfMe = async (
  text: string,
  userId: string,
  groupIds: readonly string[]
) => {
  const result = await extractMarkdown(text)
  const { mentionsUser } = await import('./runtime')

  return mentionsUser(result.references, userId, groupIds)
}
