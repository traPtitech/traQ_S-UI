import type { Ref } from 'vue'

import { embeddingOrigin } from '/@/lib/apis'
import { constructMessagesPath } from '/@/router'
import { useCommandPalette } from '/@/store/app/commandPalette'
import type { MessageId } from '/@/types/entity-ids'

const useSearchLink = (messageId: Ref<MessageId>) => {
  const { submitSearch, openCommandPalette } = useCommandPalette()
  const searchLink = () => {
    const link = `citation:${embeddingOrigin}${constructMessagesPath(messageId.value)}`
    openCommandPalette('search', {
      initialInput: link,
      focusTarget: 'palette',
      resetSearch: true
    })
    return submitSearch()
  }
  return { searchLink }
}
export default useSearchLink
