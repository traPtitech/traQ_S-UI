import useCopyText from '/@/composables/toast/useCopyText'
import useChannelPath from '/@/composables/useChannelPath'
import { embeddingOrigin } from '/@/lib/apis'
import { constructChannelPath } from '/@/router'
import type { ChannelId } from '/@/types/entity-ids'

const useCopyChannelLink = (props: { channelId: ChannelId }) => {
  const { copyText } = useCopyText()
  const { channelIdToPathString } = useChannelPath()

  const copyLink = async () => {
    const channelPath = channelIdToPathString(props.channelId)
    if (!channelPath) return
    const channelUrl = `${embeddingOrigin}${constructChannelPath(props.channelId)}`

    await copyText(`[#${channelPath}](${channelUrl})`, 'チャンネルリンク')
  }

  return { copyLink }
}

export default useCopyChannelLink
