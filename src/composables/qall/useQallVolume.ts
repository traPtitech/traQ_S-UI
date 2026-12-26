import { ref } from 'vue'

import type { TrackInfo } from '/@/composables/qall/useLiveKitSDK'
import { useUserVolume } from '/@/store/app/userVolume'

const participantVolumes = ref(new Map<string, number>())
/** 画面共有の、共有している端末ごとの音量。共有し直したり再接続したりしても変えない */
const shareVolumes = ref(new Map<string, number>())

export const clearParticipantVolumes = () => {
  participantVolumes.value.clear()
  shareVolumes.value.clear()
}

type VolumeTarget = Pick<TrackInfo, 'userId' | 'identity'>

export const useQallVolume = () => {
  const { getStore, setStore } = useUserVolume()

  const getVolume = (target: VolumeTarget): number =>
    participantVolumes.value.get(target.identity) ??
    getStore(target.userId) ??
    1

  const setVolume = (
    target: VolumeTarget,
    volume: number,
    { perDevice }: { perDevice: boolean }
  ) => {
    if (perDevice) {
      participantVolumes.value.set(target.identity, volume)
      return
    }
    participantVolumes.value.delete(target.identity)
    setStore(target.userId, volume)
  }

  const getShareVolume = ({ identity }: VolumeTarget) =>
    shareVolumes.value.get(identity) ?? 1
  const setShareVolume = ({ identity }: VolumeTarget, volume: number) => {
    shareVolumes.value.set(identity, volume)
  }

  return { getVolume, setVolume, getShareVolume, setShareVolume }
}
