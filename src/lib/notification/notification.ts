import { isAxiosError } from 'axios'
import {
  type Messaging,
  deleteToken as deleteTokenFb,
  getMessaging,
  getToken as getTokenFb,
  onMessage
} from 'firebase/messaging'

import apis from '/@/lib/apis'
import { createSingleflight } from '/@/lib/basic/async'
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
  withoutInput = false,
  signal?: AbortSignal
) => {
  const [notificationTitle, notificationOptions] = createNotificationArguments(
    options,
    withoutInput
  )

  if (navigator.serviceWorker) {
    const regist = await navigator.serviceWorker.ready
    if (signal?.aborted || window.Notification?.permission !== 'granted') return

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

const showMessage = async (data: FirebasePayloadData, signal: AbortSignal) => {
  const notification = await notify(data, false, signal)
  if (!notification || signal.aborted) return

  notification.onclick = (_event: Event) => {
    if (signal.aborted) return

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
}

const subscribeToMessages = (messaging: Messaging) => {
  const controller = new AbortController()
  const { signal } = controller

  const unsubscribe = onMessage(messaging, payload => {
    const data = payload.data as FirebasePayloadData | undefined
    if (
      !data ||
      signal.aborted ||
      window.Notification?.permission !== 'granted'
    ) {
      return
    }

    void showMessage(data, signal).catch(error => {
      // eslint-disable-next-line no-console
      console.warn('[Notification] failed to show message', error)
    })
  })

  return () => {
    controller.abort()
    unsubscribe()
  }
}

const isTokenConflict = (error: unknown) =>
  isAxiosError<{ message?: string }>(error) &&
  error.response?.status === 400 &&
  error.response.data?.message ===
    'the Token has already been associated with other user'

const getDeviceToken = (
  messaging: Messaging,
  registration: ServiceWorkerRegistration
) =>
  // サーバーが FCM トークンを受け付けるため、register() への移行は別途行う
  // eslint-disable-next-line @typescript-eslint/no-deprecated
  getTokenFb(messaging, { vapidKey, serviceWorkerRegistration: registration })

export const createNotificationDevice = (
  getWorker: GetServiceWorker | undefined
) => {
  if (!getWorker) return

  const firebaseApp = getFirebaseApp()
  if (!firebaseApp) return

  let messaging: Messaging | undefined
  let unsubscribeMessages: (() => void) | undefined
  let tokenDeletionRequired = false

  const unsubscribe = () => {
    unsubscribeMessages?.()
    unsubscribeMessages = undefined
  }

  const hasSubscription = async () => {
    const registration = await getWorker()
    return (await registration.pushManager.getSubscription()) !== null
  }

  const getMessagingForDeletion = async () => {
    const registration = await getWorker()
    const subscription = await registration.pushManager.getSubscription()
    if (!subscription || window.Notification?.permission !== 'granted') return

    // deleteToken は Worker を指定できないため、既存の購読に限り getToken で /sw.js を紐付ける
    const previousMessaging = getMessaging(firebaseApp)
    await getDeviceToken(previousMessaging, registration)
    return previousMessaging
  }

  // 削除に失敗しても、再登録前に同じトークンの削除を再試行する
  const deletePreviousToken = createSingleflight(async () => {
    const previousMessaging = messaging ?? (await getMessagingForDeletion())

    if (previousMessaging) {
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      await deleteTokenFb(previousMessaging)
    }

    tokenDeletionRequired = false
  })

  const deleteToken = () => {
    if (window.Notification?.permission !== 'granted') return

    tokenDeletionRequired = true
    void deletePreviousToken().catch(error => {
      // eslint-disable-next-line no-console
      console.warn('[Notification] token deletion failed', error)
    })
  }

  const register = async (
    signal: AbortSignal,
    retryOnConflict = true
  ): Promise<void> => {
    const registration = await getWorker()
    signal.throwIfAborted()

    if (tokenDeletionRequired) {
      await deletePreviousToken()
      signal.throwIfAborted()
    }

    if (window.Notification?.permission !== 'granted') return
    messaging ??= getMessaging(firebaseApp)
    unsubscribeMessages ??= subscribeToMessages(messaging)

    const token = await getDeviceToken(messaging, registration)
    signal.throwIfAborted()
    if (window.Notification?.permission !== 'granted') return

    try {
      await apis.registerFCMDevice({ token }, { signal })
    } catch (error) {
      // 再読み込みや外部認証を挟むと、前のユーザーのトークンが残ることがある
      if (signal.aborted || !isTokenConflict(error)) throw error

      unsubscribe()
      tokenDeletionRequired = true

      if (!retryOnConflict) throw error
      return register(signal, false)
    }
  }

  return { register, hasSubscription, unsubscribe, deleteToken }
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
