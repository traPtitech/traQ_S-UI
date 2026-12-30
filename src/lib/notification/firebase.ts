import { initializeApp } from 'firebase/app'
import type { MessagePayload, Messaging } from 'firebase/messaging'
import { getMessaging, getToken, onMessage } from 'firebase/messaging'

export const createFirebaseMessaging = (
  receive: (payload: MessagePayload) => void
) => {
  let messaging: Messaging | undefined
  let removeListener: (() => void) | undefined
  let subscription: Promise<PushSubscription | null> | undefined
  let pendingRemoval: PushSubscription | undefined
  let removal: Promise<void> | undefined

  const getSubscription = async () => {
    const registration = await navigator.serviceWorker.getRegistration('/')
    return registration?.pushManager?.getSubscription() ?? null
  }

  const captureSubscription = () => {
    // Worker の登録待ちでも、前回の起動時の購読を失効できるようにする
    subscription = getSubscription().catch(error => {
      // eslint-disable-next-line no-console
      console.warn('[Notification] Subscription lookup failed', error)
      return null
    })
  }

  const hasPushSubscription = async () => (await getSubscription()) !== null

  const disposeSession = () => {
    removeListener?.()
    removeListener = undefined
    subscription = undefined
  }

  const flushPendingUnsubscribe = async () => {
    if (!pendingRemoval) return

    // SDK の deleteToken は別タブで更新された現在の購読も解除するため、
    // このセッションの購読だけを解除し、次の getToken で更新する
    const target = pendingRemoval
    const current = await getSubscription()
    if (current?.endpoint === target.endpoint) {
      await target.unsubscribe()
    }

    pendingRemoval = undefined
  }

  const unsubscribePush = () => {
    if (!subscription) return removal

    removal ??= subscription
      .then(async target => {
        if (!target) return

        pendingRemoval = target
        await flushPendingUnsubscribe()
      })
      .finally(() => {
        removal = undefined
      })

    return removal
  }

  const acquireToken = async (
    registration: ServiceWorkerRegistration,
    signal: AbortSignal
  ) => {
    await (removal ?? flushPendingUnsubscribe())
    signal.throwIfAborted()

    const config = window.traQConfig.firebase
    if (!config || window.Notification?.permission !== 'granted') return ''

    messaging ??= getMessaging(initializeApp(config))
    removeListener ??= onMessage(messaging, receive)

    // traQ は FCM トークンを使うため、register() への移行は別途行う
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    const token = await getToken(messaging, {
      vapidKey: config.vapidKey,
      serviceWorkerRegistration: registration
    })

    signal.throwIfAborted()
    const current = await registration.pushManager.getSubscription()
    signal.throwIfAborted()
    if (!current) throw new Error('Missing push subscription')

    subscription = Promise.resolve(current)

    return token
  }

  return {
    captureSubscription,
    hasPushSubscription,
    acquireToken,
    disposeSession,
    unsubscribePush
  }
}

// https://github.com/traPtitech/traQ/blob/d9ddb993d379c75baef3526b382a923719bad743/service/fcm/impl.go#L106-L114
export type FirebasePayloadData = {
  type: string
  title: string
  body: string
  path: string
  tag: string
  icon: string
  unread?: string
}
