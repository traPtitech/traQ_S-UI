import type {
  PatchStampPaletteRequest,
  PostStampPaletteRequest
} from '@traptitech/traq'

import { computed, ref } from 'vue'

import type { AxiosRequestConfig, AxiosResponse } from 'axios'
import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useEntityCollection } from '/@/store/utils/resource/useEntityCollection'
import type { StampPalette } from '/@/types/entity'
import type { StampPaletteId } from '/@/types/entity-ids'

// FIXME: 型定義では `StampPalette['stamps']` は `Set<string>` だが，実際には `Array<string>` が返る
// openapi-generator のバグだが，どのように修正されるかわからないので一旦型の上書きによって対応する
// https://github.com/traPtitech/traQ_S-UI/issues/4612

const getStampPalettes = () =>
  apis.getStampPalettes() as unknown as Promise<AxiosResponse<StampPalette[]>>

const createMutations = () => {
  const createStampPaletteSingleflight = createSingleflight(
    apis.createStampPalette.bind(apis) as unknown as (
      postStampPaletteRequest?: PostStampPaletteRequest,
      options?: AxiosRequestConfig
    ) => Promise<AxiosResponse<StampPalette>>
  )

  const editStampPaletteSingleflight = createSingleflight(
    apis.editStampPalette.bind(apis)
  )

  const deleteStampPaletteSingleflight = createSingleflight(
    apis.deleteStampPalette.bind(apis)
  )

  return {
    createStampPaletteSingleflight,
    editStampPaletteSingleflight,
    deleteStampPaletteSingleflight
  }
}

const useStampPalettesStorePinia = defineStore('entities/stampPalettes', () => {
  const stampPalettesMap = ref(new Map<StampPaletteId, StampPalette>())
  const nonEmptyStampPaletteIds = computed(() =>
    [...stampPalettesMap.value.values()]
      .filter(palette => palette.stamps?.length > 0)
      .map(palette => palette.id)
  )

  let mutations = createMutations()
  const palettes = useEntityCollection({
    onClear: () => {
      mutations = createMutations()
    },
    entities: stampPalettesMap,
    loadAll: async () => (await getStampPalettes()).data,
    loadOne: async id =>
      (await apis.getStampPalette(id)).data as unknown as StampPalette,
    refreshOn: [
      'STAMP_PALETTE_CREATED',
      'STAMP_PALETTE_UPDATED',
      'STAMP_PALETTE_DELETED'
    ]
  })

  const createStampPalette = async (
    postStampPaletteRequest: PostStampPaletteRequest
  ): Promise<StampPalette> => {
    // FIXME: stampがSetだと400になるので、Arrayに変換
    // issue: https://github.com/traPtitech/traQ_S-UI/issues/4612
    const apiRequestPayload = {
      name: postStampPaletteRequest.name,
      description: postStampPaletteRequest.description,
      stamps: Array.from(postStampPaletteRequest.stamps)
    }
    const current = mutations

    const [{ data: createdStampPalette }, shared] =
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await current.createStampPaletteSingleflight(apiRequestPayload as any)
    if (current !== mutations)
      throw new DOMException('Session changed', 'AbortError')
    if (!shared) {
      palettes.upsert(createdStampPalette)
    }
    return createdStampPalette
  }

  const editStampPalette = async (
    stampPaletteId: StampPaletteId,
    patchStampPaletteRequest: PatchStampPaletteRequest
  ) => {
    // FIXME: stampがSetだと400になるので、Arrayに変換
    // issue: https://github.com/traPtitech/traQ_S-UI/issues/4612
    const apiRequestPayload = {
      name: patchStampPaletteRequest.name,
      description: patchStampPaletteRequest.description,
      stamps: patchStampPaletteRequest.stamps
        ? Array.from(patchStampPaletteRequest.stamps)
        : undefined
    }
    const current = mutations
    const [_, shared] = await current.editStampPaletteSingleflight(
      stampPaletteId,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      apiRequestPayload as any
    )
    if (shared || current !== mutations) return
    const paletteToUpdate = stampPalettesMap.value.get(stampPaletteId)
    if (paletteToUpdate) {
      if (apiRequestPayload.name) {
        paletteToUpdate.name = apiRequestPayload.name
      }
      if (apiRequestPayload.description) {
        paletteToUpdate.description = apiRequestPayload.description
      }
      if (apiRequestPayload.stamps) {
        paletteToUpdate.stamps = apiRequestPayload.stamps
      }
      paletteToUpdate.updatedAt = new Date().toISOString()
      palettes.upsert(paletteToUpdate)
      palettes.onChanged(stampPaletteId)
    }
  }

  const deleteStampPalette = async (stampPaletteId: StampPaletteId) => {
    const current = mutations
    const [_, shared] =
      await current.deleteStampPaletteSingleflight(stampPaletteId)
    if (!shared && current === mutations) {
      palettes.remove(stampPaletteId)
    }
  }

  return {
    stampPalettesMap,
    nonEmptyStampPaletteIds,
    ensureStampPalette: palettes.ensureOne,
    ensureStampPalettes: palettes.ensure,
    refreshStampPalettes: palettes.refresh,
    createStampPalette,
    editStampPalette,
    deleteStampPalette
  }
})

export const useStampPalettesStore = convertToRefsStore(
  useStampPalettesStorePinia
)

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useStampPalettesStorePinia, import.meta.hot)
  )
}
