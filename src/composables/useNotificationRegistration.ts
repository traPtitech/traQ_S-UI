import { type InjectionKey, inject, onScopeDispose, provide, watch } from 'vue'

import { useEventListener } from '@vueuse/core'

import { createNotificationDevice } from '/@/lib/notification/notification'
import { createNotificationRegistration } from '/@/lib/notification/registration'
import { setupServiceWorker } from '/@/lib/notification/serviceWorker'
import { useMeStore } from '/@/store/domain/me'
import { useToastStore } from '/@/store/ui/toast'

type NotificationRegistration = ReturnType<
  typeof createNotificationRegistration
>
const registrationKey: InjectionKey<NotificationRegistration> = Symbol(
  'notificationRegistration'
)

export const provideNotificationRegistration = () => {
  const { authenticatedUserId, isLoggingOut } = useMeStore()
  const { addToast } = useToastStore()

  const getWorker = setupServiceWorker(onClick => {
    addToast({
      type: 'success',
      text: 'クリックでアップデートできます',
      timeout: 10000,
      onClick
    })
  })

  const device = createNotificationDevice(getWorker)
  const registration = createNotificationRegistration(device)
  provide(registrationKey, registration)

  if (device) onScopeDispose(device.dispose)

  useEventListener(window, 'focus', registration.resume)
  useEventListener(window, 'online', registration.resume)
  useEventListener(document, 'visibilitychange', () => {
    if (document.visibilityState === 'visible') registration.resume()
  })

  watch(
    authenticatedUserId,
    (userId, _, onCleanup) => {
      if (!userId) {
        if (isLoggingOut.value) device?.deleteToken()
        return
      }

      onCleanup(registration.stop)
      void registration.start()
    },
    { immediate: true, flush: 'sync' }
  )

  return registration
}

export const useNotificationRegistration = () => {
  const registration = inject(registrationKey)
  if (!registration) throw new Error('Notification registration is missing')

  return registration
}
