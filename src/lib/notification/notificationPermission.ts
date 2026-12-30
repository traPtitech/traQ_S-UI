import { readonly, ref } from 'vue'

export const createNotificationPermission = () => {
  const permission = ref(window.Notification?.permission)
  let onRefresh: (() => void) | undefined

  const refresh = () => {
    permission.value = window.Notification?.permission
    onRefresh?.()
  }

  const onVisibilityChange = () => {
    if (
      !document.hidden ||
      permission.value !== window.Notification?.permission
    ) {
      refresh()
    }
  }

  const requestPermission = async () => {
    try {
      await window.Notification.requestPermission()
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('[Notification] Permission request failed', error)
    }

    refresh()
  }

  const start = (listener: () => void) => {
    onRefresh = listener
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', onVisibilityChange)
    refresh()
  }

  const stop = () => {
    window.removeEventListener('focus', refresh)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    onRefresh = undefined
  }

  return {
    permission: readonly(permission),
    requestPermission,
    refresh,
    start,
    stop
  }
}
