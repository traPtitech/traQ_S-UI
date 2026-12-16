import { ChannelViewState } from '@traptitech/traq'

import { computed, watchEffect } from 'vue'
import { useRoute } from 'vue-router'

import { useDocumentVisibility, useWindowFocus } from '@vueuse/core'

import { changeViewState } from '/@/lib/websocket'
import { RouteName } from '/@/router'
import { useViewStateSenderStore } from '/@/store/domain/viewStateSenderStore'
import { useMainViewStore } from '/@/store/ui/mainView'

const useViewStateSender = () => {
  const route = useRoute()
  const { primaryView } = useMainViewStore()
  const { visibleLatest, isTyping } = useViewStateSenderStore()

  const currentChannelId = computed(() => {
    // ルートがチャンネルでないときは閲覧チャンネルをnullにするため
    if (
      route.name !== RouteName.Channel &&
      route.name !== RouteName.User &&
      route.name !== RouteName.File
    ) {
      return undefined
    }
    if (
      primaryView.value.type === 'channel' ||
      primaryView.value.type === 'dm'
    ) {
      return primaryView.value.channelId
    }
    return undefined
  })

  const visibility = useDocumentVisibility()
  const focused = useWindowFocus()
  const state = computed(() => {
    if (visibility.value !== 'visible' || !focused.value) {
      return ChannelViewState.None
    }

    if (
      !currentChannelId.value ||
      ![...visibleLatest.value.values()].includes(currentChannelId.value)
    ) {
      return ChannelViewState.StaleViewing
    }

    // 最新メッセージ閲覧中でない場合はタイピング中でもEditingにしてはいけない
    // (Editingにすると未読に追加されなくなるため)
    return isTyping.value
      ? ChannelViewState.Editing
      : ChannelViewState.Monitoring
  })

  watchEffect(() => {
    if (!currentChannelId.value) {
      changeViewState(null)
      return
    }
    changeViewState(currentChannelId.value, state.value)
  })
}

export default useViewStateSender
