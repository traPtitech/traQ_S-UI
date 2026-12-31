import type { FirebaseApp } from 'firebase/app'
import {
  deleteToken as deleteTokenFb,
  getMessaging,
  getToken as getTokenFb,
  onMessage
} from 'firebase/messaging'

import apis from '/@/lib/apis'
import { isPWA, isWebKit } from '/@/lib/dom/browser'
import router from '/@/router'
import { useToastStore } from '/@/store/ui/toast'
import type { NotificationClickEvent } from '/@/types/InlineNotificationReplies'
import type { ChannelId, DMChannelId } from '/@/types/entity-ids'

import type { FirebasePayloadData } from './firebase'
import { getFirebaseApp } from './firebase'
import { createNotificationArgumentsCreator } from './notificationArguments'
import type { GetServiceWorker } from './serviceWorker'

const appName = window.traQConfig.name || 'traQ'
const ignoredChannels = window.traQConfig.inlineReplyDisableChannels ?? []
const vapidKey = window.traQConfig.firebase?.vapidKey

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
  if (window.Notification?.permission === 'granted') {
    return new Notification(notificationTitle, notificationOptions)
  }
  return null
}

export const requestInitialPermission = (
  requestPermission: () => Promise<NotificationPermission>
) => {
  if (window.Notification?.permission !== 'default') return

  const allow = async () => {
    try {
      if ((await requestPermission()) === 'granted') {
        await notify({ title: `ようこそ${appName}へ！！` }, true)
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('[Notification] permission request failed', error)
    }
  }

  // WebKit ではユーザージェスチャーを起点としたポップアップのみ許可される
  if (isWebKit() && isPWA()) {
    const { addToast, deleteToast } = useToastStore()

    addToast({
      type: 'info',
      text: '【通知を有効にしてください】\nメッセージ受信時に通知が届くようになります。（クリックで許可）',
      timeout: Infinity,
      onClick: id => {
        deleteToast(id)
        return allow()
      }
    })
    return
  }

  void allow()
}

const setupMessaging = (firebaseApp: FirebaseApp) => {
  const messaging = getMessaging(firebaseApp)

  const unsubscribe = onMessage(messaging, async payload => {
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

  return { messaging, unsubscribe }
}

export const createNotificationDevice = (
  getWorker: GetServiceWorker | undefined
) => {
  if (!getWorker) return

  const firebaseApp = getFirebaseApp()
  if (!firebaseApp) return

  let client: ReturnType<typeof setupMessaging> | undefined
  let pendingDeletion: Promise<unknown> | undefined

  const deleteToken = () => {
    if (
      pendingDeletion ||
      !client ||
      window.Notification?.permission !== 'granted'
    ) {
      return
    }

    // eslint-disable-next-line @typescript-eslint/no-deprecated
    pendingDeletion = deleteTokenFb(client.messaging)
      .catch(error => {
        // eslint-disable-next-line no-console
        console.warn('[Notification] token deletion failed', error)
      })
      .finally(() => {
        pendingDeletion = undefined
      })
  }

  const getToken = async (signal: AbortSignal) => {
    const registration = await getWorker()
    signal.throwIfAborted()

    if (pendingDeletion) {
      await pendingDeletion
      signal.throwIfAborted()
    }

    client ??= setupMessaging(firebaseApp)

    // サーバーが FCM トークンを受け付けるため、register() への移行は別途行う
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    return getTokenFb(client.messaging, {
      vapidKey,
      serviceWorkerRegistration: registration
    })
  }

  return {
    getToken,
    registerDevice: (token: string) => apis.registerFCMDevice({ token }),
    deleteToken,
    dispose: () => client?.unsubscribe()
  }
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
