'use client'

import type { FirebaseApp } from 'firebase/app'
import type { Auth, GoogleAuthProvider } from 'firebase/auth'
import type { Firestore } from 'firebase/firestore'

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
}

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId
)

export interface FirebaseClient {
  app: FirebaseApp
  auth: Auth
  db: Firestore
  googleProvider: GoogleAuthProvider
}

let clientPromise: Promise<FirebaseClient | null> | null = null

export async function getFirebaseClient(): Promise<FirebaseClient | null> {
  if (!isFirebaseConfigured || typeof window === 'undefined') return null
  if (!clientPromise) {
    clientPromise = (async () => {
      const [{ getApp, getApps, initializeApp }, { GoogleAuthProvider, getAuth }, { getFirestore }] =
        await Promise.all([
          import('firebase/app'),
          import('firebase/auth'),
          import('firebase/firestore'),
        ])
      const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig)
      const auth = getAuth(app)
      const db = getFirestore(app)
      const googleProvider = new GoogleAuthProvider()
      googleProvider.setCustomParameters({ prompt: 'select_account' })
      return { app, auth, db, googleProvider }
    })()
  }
  return clientPromise
}
