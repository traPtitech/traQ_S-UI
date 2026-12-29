import { computed } from 'vue'

import { useQuery } from '@tanstack/vue-query'

import { buildFilePath } from '/@/lib/apis'
import { mimeToFileType, prettifyFileSize } from '/@/lib/basic/file'
import { fileMetaOptions } from '/@/queries/messageResources'
import { useChannelsStore } from '/@/store/entities/channels'
import type { ChannelId, FileId } from '/@/types/entity-ids'

import useFileLink from './useFileLink'

const useFileMeta = (props: {
  fileId: FileId
  /** 表示しているチャンネル */
  channelId?: ChannelId
}) => {
  const { dmChannelsMap } = useChannelsStore()

  const { data: fileMeta } = useQuery(
    computed(() => fileMetaOptions(props.fileId))
  )
  const { fileLink, onFileLinkClick, onFileDownloadLinkClick } =
    useFileLink(props)
  const fileRawPath = computed(() =>
    fileMeta.value ? buildFilePath(fileMeta.value.id) : ''
  )
  const fileType = computed(() =>
    fileMeta.value ? mimeToFileType(fileMeta.value.mime) : 'file'
  )
  const isAnimatedImage = computed(
    () => fileMeta.value?.isAnimatedImage ?? false
  )
  const fileSize = computed(() =>
    fileMeta.value ? prettifyFileSize(fileMeta.value.size) : '0B'
  )
  const canShow = computed(() => {
    const fileChannel = fileMeta.value?.channelId
    // DMのメッセージは同じDMチャンネルから表示されてる場合だけ表示する
    return fileChannel
      ? !dmChannelsMap.value.has(fileChannel) || fileChannel === props.channelId
      : true
  })

  return {
    fileMeta,
    fileLink,
    onFileLinkClick,
    fileRawPath,
    fileType,
    isAnimatedImage,
    fileSize,
    canShow,
    onFileDownloadLinkClick
  }
}

export default useFileMeta
