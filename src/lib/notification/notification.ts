import { isAxiosError } from 'axios'

import apis from '/@/lib/apis'
import { isIOSApp, isPWA, isWebKit } from '/@/lib/dom/browser'
import router from '/@/router'
import { useToastStore } from '/@/store/ui/toast'
import type { NotificationClickEvent } from '/@/types/InlineNotificationReplies'
import type { ChannelId, DMChannelId } from '/@/types/entity-ids'

import { createDeviceRegistration } from './deviceRegistration'
import type { FirebasePayloadData } from './firebase'
import { createFirebaseMessaging } from './firebase'
import { createNotificationArgumentsCreator } from './notificationArguments'
import { createNotificationPermission } from './notificationPermission'
import {
  canUseServiceWorker,
  getServiceWorkerRegistration
} from './serviceWorker'

const appName = window.traQConfig.name || 'traQ'
const ignoredChannels = window.traQConfig.inlineReplyDisableChannels ?? []

const createNotificationArguments = createNotificationArgumentsCreator(
  appName,
  ignoredChannels
)

const notify = async (
  options: Partial<FirebasePayloadData>,
  withoutInput = false
) => {
  const [notificationTitle, notificationOptions] = createNotificationArguments(
    options,
    withoutInput
  )

  if (navigator.serviceWorker) {
    const regist = await navigator.serviceWorker.ready
    // mac SafariだとshowNotificationが存在しない
    if (regist.showNotification) {
      return regist.showNotification(notificationTitle, notificationOptions)
    }
  }
  if (Notification?.permission === 'granted') {
    return new Notification(notificationTitle, notificationOptions)
  }
  return null
}

let sessionUserId: string | undefined
let permissionToastId: number | undefined

const firebase = createFirebaseMessaging(async payload => {
  const data = payload.data as FirebasePayloadData | undefined
  if (!data) return

  const notification = await notify(data)
  if (!notification) return

  notification.onclick = (_event: Event) => {
    const event = _event as NotificationClickEvent
    if (event.reply) {
      const channelID = data.tag?.slice('c:'.length)
      if (channelID) {
        apis.postMessage(channelID, {
          content: event.reply,
          embed: true
        })
      } else {
        // eslint-disable-next-line no-console
        console.error('[Notification] reply channel id was missing')
      }

      return
    }

    window.focus()

    if (data.path) {
      // 同じ場所に移動しようとした際のエラーを消す
      // eslint-disable-next-line @typescript-eslint/no-empty-function
      router.push(data.path).catch(() => {})
    }
  }
})

export const notificationPermission = createNotificationPermission()

export const deviceRegistration = createDeviceRegistration(
  () => isIOSApp(window) || window.Notification?.permission === 'granted',
  async signal => {
    if (isIOSApp(window)) {
      return window.iOSToken === 'No Token' ? '' : window.iOSToken
    }

    const registration = await getServiceWorkerRegistration()
    signal.throwIfAborted()

    return firebase.acquireToken(registration, signal)
  },
  async (token, signal) => {
    try {
      await apis.registerFCMDevice({ token }, { signal })
    } catch (error) {
      // 前ユーザーに紐づいたトークンで通知を受け続けるのを防ぐ
      if (
        !signal.aborted &&
        !isIOSApp(window) &&
        isAxiosError(error) &&
        error.response?.status === 400
      ) {
        const removal = firebase.unsubscribePush()
        firebase.disposeSession()
        await removal
        return 'renew' as const
      }

      throw error
    }
  },
  notificationPermission.refresh
)

const dismissPermissionToast = () => {
  if (permissionToastId === undefined) return

  useToastStore().deleteToast(permissionToastId)
  permissionToastId = undefined
}

const syncDeviceRegistration = () => {
  const permission = notificationPermission.permission.value
  if (permission !== 'default') dismissPermissionToast()

  if (
    permission !== 'granted' ||
    !canUseServiceWorker ||
    !window.traQConfig.firebase
  ) {
    deviceRegistration.stop()
    return
  }

  // 非表示中に権限を取り消して再許可すると、権限が同じでも購読は失効する
  deviceRegistration.start()
  void deviceRegistration.revalidate(firebase.hasPushSubscription)
}

const requestInitialPermission = async () => {
  await notificationPermission.requestPermission()

  if (notificationPermission.permission.value === 'granted') {
    await notify({ title: `ようこそ${appName}へ！！` }, true)
  }
}

export const startNotificationSession = (userId: string) => {
  if (sessionUserId === userId) return

  if (sessionUserId !== undefined) stopNotificationSession()
  sessionUserId = userId

  if (isIOSApp(window)) {
    deviceRegistration.start()
    return
  }

  if (canUseServiceWorker && window.traQConfig.firebase) {
    firebase.captureSubscription()
  }

  notificationPermission.start(syncDeviceRegistration)

  if (notificationPermission.permission.value === 'default') {
    // WebKit ではユーザージェスチャーから許可を求める必要がある
    if (isWebKit() && isPWA()) {
      const { addToast } = useToastStore()

      permissionToastId = addToast({
        type: 'info',
        text: '【通知を有効にしてください】\nメッセージ受信時に通知が届くようになります。（クリックで許可）',
        timeout: Infinity,
        onClick: () => {
          dismissPermissionToast()
          void requestInitialPermission()
        }
      })
    } else {
      void requestInitialPermission()
    }
  }
}

export const stopNotificationSession = () => {
  if (sessionUserId === undefined) return

  sessionUserId = undefined

  notificationPermission.stop()
  dismissPermissionToast()
  deviceRegistration.stop()
  firebase.disposeSession()
}

export const logoutNotifications = () => {
  void firebase.unsubscribePush()?.catch(error => {
    // eslint-disable-next-line no-console
    console.warn('[Notification] Push unsubscribe failed', error)
  })

  stopNotificationSession()
}

export const removeNotification = async (
  channelId: ChannelId | DMChannelId
) => {
  const registration = await navigator.serviceWorker?.getRegistration()
  if (!registration) return

  // Safari(mac/iOS)ともにgetNotificationsが存在しない
  const notifications = await registration.getNotifications?.({
    tag: `c:${channelId}`
  })
  notifications.forEach(notification => notification.close())
}
