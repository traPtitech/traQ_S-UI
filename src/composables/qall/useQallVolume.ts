import {
  type TrackInfo,
  useLiveKitSDK
} from '/@/composables/qall/useLiveKitSDK'
import type { ParticipantDevice } from '/@/composables/qall/useQall'
import { useUserVolume } from '/@/store/app/userVolume'

type VolumeTarget = Pick<TrackInfo, 'userId' | 'identity'>

export const useQallVolume = () => {
  const { session } = useLiveKitSDK()
  const { getStore, setStore } = useUserVolume()

  const getVolume = (target: VolumeTarget): number =>
    session.value?.deviceVolumes.get(target.identity) ??
    getStore(target.userId) ??
    1

  /** 1台だけで参加している人の音量は、次の通話でも使えるよう、その人の音量として保存する */
  const isVolumeSaved = ({ position }: ParticipantDevice) =>
    position.count === 1

  const setVolume = (device: ParticipantDevice, volume: number) => {
    if (!isVolumeSaved(device)) {
      session.value?.deviceVolumes.set(device.identity, volume)
      return
    }
    session.value?.deviceVolumes.delete(device.identity)
    setStore(device.userId, volume)
  }

  const getShareVolume = ({ identity }: VolumeTarget) =>
    session.value?.shareVolumes.get(identity) ?? 1
  const setShareVolume = ({ identity }: VolumeTarget, volume: number) => {
    session.value?.shareVolumes.set(identity, volume)
  }

  return {
    getVolume,
    isVolumeSaved,
    setVolume,
    getShareVolume,
    setShareVolume
  }
}
