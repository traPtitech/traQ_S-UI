import { ref } from 'vue'

type RegistrationState =
  'stopped' | 'idle' | 'registering' | 'slow' | 'failed' | 'registered'

interface NotificationDevice {
  getToken: (signal: AbortSignal) => Promise<string>
  registerDevice: (token: string) => Promise<unknown>
}

export const createNotificationRegistration = (device?: NotificationDevice) => {
  const permission = ref(window.Notification?.permission)
  const registrationState = ref<RegistrationState>('stopped')

  let attempt: AbortController | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const reset = (state: 'stopped' | 'idle' | 'registering') => {
    attempt?.abort()
    clearTimeout(timer)
    registrationState.value = state
  }

  const syncPermission = () => {
    permission.value = window.Notification?.permission
    if (permission.value === 'granted') return true

    if (registrationState.value !== 'stopped') reset('idle')
    return false
  }

  const register = async (retry: boolean) => {
    if (!device || registrationState.value === 'stopped' || !syncPermission()) {
      return
    }

    reset('registering')
    attempt = new AbortController()
    const { signal } = attempt

    // PushManager.subscribe の応答が遅い場合も、手動で再試行するまでは結果を利用する
    timer = setTimeout(() => {
      registrationState.value = 'slow'
    }, 15000)

    try {
      const token = await device.getToken(signal)
      if (signal.aborted || !syncPermission()) return

      await device.registerDevice(token)
      if (signal.aborted) return

      clearTimeout(timer)
      registrationState.value = 'registered'
    } catch (error) {
      if (signal.aborted) return

      clearTimeout(timer)
      registrationState.value = 'failed'

      // eslint-disable-next-line no-console
      console.warn('[Notification] device registration failed', error)

      if (retry) {
        timer = setTimeout(() => register(false), 5000)
      }
    }
  }

  const refreshPermission = () => {
    if (syncPermission() && registrationState.value === 'idle') {
      return register(true)
    }
  }

  const resume = () =>
    registrationState.value === 'failed' ? register(true) : refreshPermission()

  const requestPermission = async () => {
    const result = await Notification.requestPermission()
    void refreshPermission()
    return result
  }

  const start = () => {
    reset('idle')
    return refreshPermission()
  }

  return {
    permission,
    registrationState,
    requestPermission,
    refreshPermission,
    resume,
    start,
    stop: () => reset('stopped'),
    retryRegistration: () => register(true)
  }
}
