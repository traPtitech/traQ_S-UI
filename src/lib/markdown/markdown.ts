import type { ReferenceKind } from '@traq-flavored-markdown/traq'
import type { HtmlRendererOptions } from '@traq-flavored-markdown/traq/renderer'

import useChannelPath from '/@/composables/useChannelPath'
import { buildFilePath, embeddingOrigin } from '/@/lib/apis'
import { useMeStore } from '/@/store/domain/me'
import { useChannelsStore } from '/@/store/entities/channels'
import { useGroupsStore } from '/@/store/entities/groups'
import { useStampsStore } from '/@/store/entities/stamps'
import { useUsersStore } from '/@/store/entities/users'

import type { Processors } from './runtime'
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

let processors: Processors
let loading: Promise<void> | undefined
let initialization: Promise<void> | undefined
let isReady = false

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
    const { createProcessors } = await import('./runtime')
    processors = await createProcessors(embeddingOrigin, presentation)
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

  return processors.document.parse(text)
}

type MessageView = 'standard' | 'condensed'

const renderView = (text: string, view: MessageView): MarkdownRenderResult => {
  const { body, links } = processors[view].parse(text)

  return {
    rawText: text,
    renderedText: body.replace(
      /<(p|h[1-6]|li|th|td)(?=[\s>])/g,
      '<$1 dir="auto"'
    ),
    embeddings: [...links]
  }
}

const renderWithFallback = (text: string, view: MessageView) =>
  withFallback(fallbackRender(text), async () => {
    await waitForMarkdownReady()

    return renderView(text, view)
  })

export const render = (text: string) => renderWithFallback(text, 'standard')

export const renderCondensedIfReady = (text: string) => {
  if (!isReady) return

  try {
    return renderView(text, 'condensed')
  } catch {
    // Let the asynchronous path handle rendering errors and return a fallback.
    return undefined
  }
}

export const renderCondensed = (text: string) =>
  renderWithFallback(text, 'condensed')

export const renderInline = renderCondensed

export const endsWithEmbeddedLink = (text: string) =>
  withFallback(false, async () => {
    await waitForMarkdownReady()

    return processors.endsWithLink.parse(text)
  })

export const embedInternalLinks = (
  text: string,
  resolve: (kind: ReferenceKind, name: string) => string | undefined
) =>
  withFallback(text, async () => {
    await loadMarkdown()

    return processors.embed.parse(text).apply(resolve)
  })

export const unembedInternalLinks = (text: string) =>
  withFallback(text, async () => {
    await loadMarkdown()

    return processors.restore.parse(text)
  })

export const detectMentionOfMe = async (
  text: string,
  userId: string,
  groupIds: readonly string[]
) => {
  await loadMarkdown()
  const result = processors.extraction.parse(text)

  return processors.mentionsUser(result.references, userId, groupIds)
}
