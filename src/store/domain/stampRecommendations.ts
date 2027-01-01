import { computed, ref } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import apis from '/@/lib/apis'
import { useFeatureFlagSettings } from '/@/store/app/featureFlagSettings'
import { useStampHistory } from '/@/store/domain/stampHistory'
import { useStampsStore } from '/@/store/entities/stamps'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'
import { useResource } from '/@/store/utils/resource/useResource'
import type { StampId } from '/@/types/entity-ids'

const useStampRecommendationsPinia = defineStore(
  'domain/stampRecommendations',
  () => {
    const stampsStore = useStampsStore()

    const stampToRecommendationScore = ref(new Map<StampId, number>())

    const stampRecommendations = computed(() =>
      [...stampToRecommendationScore.value.keys()]
        .filter(stampId => stampsStore.stampsMap.value.has(stampId))
        .sort((stampId1, stampId2) => {
          const score1 = stampToRecommendationScore.value.get(stampId1) ?? 0
          const score2 = stampToRecommendationScore.value.get(stampId2) ?? 0
          return score2 - score1
        })
    )

    const recentlyRecorded = new Map<StampId, ReturnType<typeof setTimeout>>()
    const recordStampUsage = (stampId: StampId) => {
      if (recentlyRecorded.has(stampId)) return
      recentlyRecorded.set(
        stampId,
        setTimeout(() => {
          recentlyRecorded.delete(stampId)
        }, 50)
      )

      // 次の同期まで使った直後のスタンプを候補に含めるための暫定スコア
      const score = (stampToRecommendationScore.value.get(stampId) ?? 0) + 1
      stampRecommendationsResource.buffer?.set(stampId, score)
      stampToRecommendationScore.value.set(stampId, score)
    }

    const stampRecommendationsResource = useResource({
      load: async () => (await apis.getMyStampRecommendations()).data,
      createBuffer: () => new Map<StampId, number>(),
      apply: (data, used) => {
        const scores = new Map(data.map(h => [h.stampId, h.score]))

        // サーバーで集計済みの利用を二重に加算しないよう大きい方を採用
        for (const [id, score] of used) {
          scores.set(id, Math.max(scores.get(id) ?? 0, score))
        }

        stampToRecommendationScore.value = scores
      },
      clear: () => {
        for (const timer of recentlyRecorded.values()) clearTimeout(timer)
        stampToRecommendationScore.value.clear()
        recentlyRecorded.clear()
      },
      syncOnReady: false
    })

    return {
      stampRecommendations,
      stampRecommendationsAvailable: stampRecommendationsResource.available,
      refreshStampRecommendations: stampRecommendationsResource.refresh,
      recordStampUsage,
      ensureStampRecommendations: stampRecommendationsResource.ensure
    }
  }
)

export const useStampRecommendations = convertToRefsStore(
  useStampRecommendationsPinia
)

export const useTopStampIds = () => {
  const { featureFlags } = useFeatureFlagSettings()
  const { stampRecommendations } = useStampRecommendations()
  const { recentStampIds } = useStampHistory()

  const topStampIds = computed(() =>
    featureFlags.value.stamp_recommendation_v4.enabled
      ? stampRecommendations.value
      : recentStampIds.value
  )

  return { topStampIds }
}

if (import.meta.hot) {
  import.meta.hot.accept(
    acceptHMRUpdate(useStampRecommendationsPinia, import.meta.hot)
  )
}
