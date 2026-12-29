import { computed } from 'vue'

import { acceptHMRUpdate, defineStore } from 'pinia'

import useIndexedDbValue from '/@/composables/storage/useIndexedDbValue'
import { isWebKit } from '/@/lib/dom/browser'
import { telemetry } from '/@/lib/telemetry'
import type { FeatureFlagSource } from '/@/lib/telemetry/events'
import { convertToRefsStore } from '/@/store/utils/convertToRefsStore'

type FeatureFlagDescription = {
  title: string
  description: string
  defaultValue: boolean
  endAt: Date // 最大一ヶ月先を指定し、それ以上先は指定しない
}

export type FeatureFlag = FeatureFlagDescription & { enabled: boolean }

/*
  *** FeatureFlag の利用仮ルール ***
  - 日時の指定を不必要に長くしない （FeatureFlag の利用を前提とした・FeatureFlag を乱用した運用を避けるため。期間中に本実装するかを検討する）
  - 利用しなくなった FeatureFlag は削除する
  - 仮ルールなので必要に応じて変えてほしいです
*/

export const featureFlagDescriptions = {
  flag_test: {
    title: 'フラグテスト・サンプル用',
    description: '「提供終了日」の表記がひらがなになります。',
    defaultValue: false,
    endAt: new Date('9999-12-31T00:00')
  },
  contain_strict_alternate: {
    title: 'contain: strict の代替',
    description:
      '「contain: strict」を「contain: inline-size layout paint style」で代替します。 ' +
      'WebKit 系ブラウザ (Safari など）でレイアウトが崩れる場合に有効にすることで不具合が解消される可能性があります。',
    defaultValue: isWebKit(),
    endAt: new Date('9999-12-31T00:00')
  },
  // 旧フラグの保存値を引き継がず、既存ユーザーも有効な状態から始める
  stamp_recommendation_v4: {
    title: 'スタンプのレコメンデーション',
    description:
      'スタンプピッカーにおすすめタブを追加し、タブの並び順を変更できるようにします。ホバーメニューの表示元は「スタンプパレット」設定で選べます。',
    defaultValue: true,
    endAt: new Date('2027-01-31T23:59')
  },
  message_scroll_anchor: {
    title: 'メッセージのスクロール位置の保持',
    description:
      '画像や埋め込みコンテンツの読み込みなどでメッセージの高さが変化したときに、閲覧中のメッセージの表示位置を保つようにします。',
    defaultValue: false,
    endAt: new Date('2027-01-28T23:59')
  }
} as const satisfies Record<string, FeatureFlagDescription>

export type FeatureFlagKey = keyof typeof featureFlagDescriptions

type State = {
  status: Map<FeatureFlagKey, boolean | undefined>
}

const useFlagSettingsPinia = defineStore('app/featureFlagSettings', () => {
  const initialValue: State = {
    status: new Map<FeatureFlagKey, boolean | undefined>()
  }

  const [state, restoring, restoringPromise] = useIndexedDbValue(
    'store/app/featureFlagSettings',
    1,
    {},
    initialValue
  )

  const getFeatureFlagState = (
    flag: FeatureFlagKey
  ): { enabled: boolean; source: FeatureFlagSource } => {
    const featureFlag = featureFlagDescriptions[flag]
    if (featureFlag.endAt < new Date()) {
      return { enabled: false, source: 'expired' }
    }
    const override = state.status.get(flag)
    return {
      enabled: override ?? featureFlag.defaultValue,
      source: override === undefined ? 'default' : 'override'
    }
  }

  const featureFlags = computed(() => {
    return Object.fromEntries(
      Object.entries(featureFlagDescriptions).map(([flag, featureFlag]) => [
        flag,
        {
          title: featureFlag.title,
          description: featureFlag.description,
          defaultValue: featureFlag.defaultValue,
          endAt: featureFlag.endAt,
          enabled: getFeatureFlagState(flag as FeatureFlagKey).enabled
        }
      ])
    ) as Record<FeatureFlagKey, FeatureFlag>
  })

  const updateFeatureFlagStatus = async (
    flag: FeatureFlagKey,
    enabled: boolean
  ) => {
    await restoringPromise
    const previousEnabled = getFeatureFlagState(flag).enabled
    state.status.set(flag, enabled)
    const currentEnabled = getFeatureFlagState(flag).enabled
    if (
      previousEnabled !== currentEnabled &&
      document.visibilityState === 'visible'
    ) {
      void telemetry.track('feature_flag_changed', {
        flag,
        enabled: currentEnabled,
        previous_enabled: previousEnabled
      })
    }
  }

  return {
    updateFeatureFlagStatus,
    getFeatureFlagState,
    featureFlags,
    restoring
  }
})

export const useFeatureFlagSettings = convertToRefsStore(useFlagSettingsPinia)

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useFlagSettingsPinia, import.meta.hot))
}
