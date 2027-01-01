import { type FirebaseApp, initializeApp } from 'firebase/app'

let firebaseApp: FirebaseApp | undefined

export const getFirebaseApp = () => {
  if (firebaseApp) return firebaseApp

  if (window.traQConfig.firebase === undefined) {
    return undefined
  }

  try {
    firebaseApp = initializeApp(window.traQConfig.firebase)
    return firebaseApp
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn('[Firebase] failed to initialize', e)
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
