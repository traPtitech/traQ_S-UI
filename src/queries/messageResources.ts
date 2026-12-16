import { computed } from 'vue'

import { queryOptions, useQueries } from '@tanstack/vue-query'

import apis from '/@/lib/apis'
import type { ExternalUrl, FileId } from '/@/types/entity-ids'

export const fileMetaOptions = (id: FileId) =>
  queryOptions({
    queryKey: ['file-meta', id],
    queryFn: async ({ signal }) =>
      (await apis.getFileMeta(id, { signal })).data,
    staleTime: Infinity,
    retry: false
  })

export const useFileMetadata = (ids: () => readonly FileId[]) =>
  useQueries({
    queries: computed(() => [...new Set(ids())].map(fileMetaOptions))
  })

export const ogpOptions = (url: ExternalUrl) =>
  queryOptions({
    queryKey: ['ogp', url],
    queryFn: async ({ signal }) => {
      const { data } = await apis.getOgp(url, { signal })

      return data.type === 'empty' ? null : data
    },
    staleTime: Infinity,
    retry: false
  })
