import {
  type TrackInfo,
  useLiveKitSDK
} from '/@/composables/qall/useLiveKitSDK'
import { useUserVolume } from '/@/store/app/userVolume'

type VolumeTarget = Pick<TrackInfo, 'userId' | 'identity'>

export const useQallVolume = () => {
  const { session } = useLiveKitSDK()
  const { getStore, setStore } = useUserVolume()

  const getVolume = (target: VolumeTarget): number =>
    session.value?.deviceVolumes.get(target.identity) ??
    getStore(target.userId) ??
    1

  const setVolume = (
    target: VolumeTarget,
    volume: number,
    { perDevice }: { perDevice: boolean }
  ) => {
    if (perDevice) {
      session.value?.deviceVolumes.set(target.identity, volume)
      return
    }
    session.value?.deviceVolumes.delete(target.identity)
    setStore(target.userId, volume)
  }

  const getShareVolume = ({ identity }: VolumeTarget) =>
    session.value?.shareVolumes.get(identity) ?? 1
  const setShareVolume = ({ identity }: VolumeTarget, volume: number) => {
    session.value?.shareVolumes.set(identity, volume)
  }

  return { getVolume, setVolume, getShareVolume, setShareVolume }
}
