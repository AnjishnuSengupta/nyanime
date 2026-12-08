'use client'

import { useEffect } from 'react'
import { getFirebaseClient, isFirebaseConfigured } from '@/lib/firebase'
import { getUserDocument } from '@/lib/firebase-auth'
import { userActions } from '@/lib/user-store'

export function FirebaseSync() {
  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    }

    if (!isFirebaseConfigured) return

    let unsub: (() => void) | undefined
    let cancelled = false

    void (async () => {
      const [client, { onAuthStateChanged }] = await Promise.all([
        getFirebaseClient(),
        import('firebase/auth'),
      ])
      if (!client || cancelled) return

      unsub = onAuthStateChanged(client.auth, async (fbUser) => {
        if (!fbUser) return
        const docProfile = await getUserDocument(fbUser.uid)
        const displayName =
          docProfile?.username || fbUser.displayName || fbUser.email?.split('@')[0] || 'Animator'
        const email = docProfile?.email || fbUser.email || ''
        userActions.signIn(displayName, email, fbUser.uid, docProfile?.avatar ?? fbUser.photoURL ?? null)
      })
    })()

    return () => {
      cancelled = true
      unsub?.()
    }
  }, [])

  return null
}
