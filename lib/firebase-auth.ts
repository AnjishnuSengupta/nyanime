'use client'

import type { User } from 'firebase/auth'
import type { Timestamp } from 'firebase/firestore'
import { AVATARS } from './avatars'
import { getFirebaseClient, isFirebaseConfigured } from './firebase'

export interface FirestoreWatchlistItem {
  animeId: number
  addedAt: Date | Timestamp
}

export interface FirestoreFavoriteItem {
  animeId: number
  addedAt: Date | Timestamp
}

export interface FirestoreHistoryItem {
  animeId: number
  episodeId: number
  progress: number
  timestamp: number
  watchTime?: number
  duration?: number
  totalEpisodes?: number
  category?: 'sub' | 'dub'
  lastWatched: Date | Timestamp | string
  animeTitle?: string
  animeSlug?: string
}

export interface FirestoreUserProfile {
  id: string
  username: string
  email: string
  avatar: string | null
  createdAt: Date
  watchlist: FirestoreWatchlistItem[]
  history: FirestoreHistoryItem[]
  favorites: FirestoreFavoriteItem[]
}

function formatAuthError(error: unknown, fallback: string): Error {
  const err = error as { code?: string; message?: string }
  switch (err?.code) {
    case 'auth/email-already-in-use':
      return new Error('This email is already registered.')
    case 'auth/weak-password':
      return new Error('Password should be at least 6 characters.')
    case 'auth/invalid-email':
      return new Error('Enter a valid email address.')
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return new Error('Invalid email or password.')
    case 'auth/too-many-requests':
      return new Error('Too many failed attempts. Try again later.')
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return new Error('Sign-in cancelled.')
    case 'auth/popup-blocked':
      return new Error('Popup blocked. Allow popups for this site and try again.')
    case 'auth/unauthorized-domain':
      return new Error('This domain is not authorized for Google Sign-In.')
    case 'auth/account-exists-with-different-credential':
      return new Error('An account already exists with this email using another sign-in method.')
    default:
      return new Error(err?.message || fallback)
  }
}

export async function ensureUserDocument(
  user: User,
  overrides: { username?: string; avatar?: string | null } = {}
): Promise<FirestoreUserProfile> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Firestore is not configured.')
  const { doc, getDoc, setDoc } = await import('firebase/firestore')
  const userRef = doc(client.db, 'users', user.uid)
  const snap = await getDoc(userRef)

  if (!snap.exists()) {
    const newDoc: FirestoreUserProfile = {
      id: user.uid,
      username: overrides.username || user.displayName || user.email?.split('@')[0] || 'Animator',
      email: user.email || '',
      avatar: overrides.avatar ?? user.photoURL ?? AVATARS[0].url,
      createdAt: new Date(),
      watchlist: [],
      history: [],
      favorites: [],
    }
    await setDoc(userRef, newDoc)
    return newDoc
  }

  const data = snap.data()
  return {
    id: user.uid,
    username: data.username || user.displayName || user.email?.split('@')[0] || 'Animator',
    email: data.email || user.email || '',
    avatar: data.avatar ?? user.photoURL ?? null,
    createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : new Date(),
    watchlist: Array.isArray(data.watchlist) ? data.watchlist : [],
    history: Array.isArray(data.history) ? data.history : [],
    favorites: Array.isArray(data.favorites) ? data.favorites : [],
  }
}

export async function getUserDocument(userId: string): Promise<FirestoreUserProfile | null> {
  if (!isFirebaseConfigured) return null
  try {
    const client = await getFirebaseClient()
    if (!client) return null
    const { doc, getDoc } = await import('firebase/firestore')
    const snap = await getDoc(doc(client.db, 'users', userId))
    if (!snap.exists()) return null
    const data = snap.data()
    return {
      id: userId,
      username: data.username || 'Animator',
      email: data.email || '',
      avatar: data.avatar ?? null,
      createdAt: data.createdAt?.toDate ? data.createdAt.toDate() : new Date(),
      watchlist: Array.isArray(data.watchlist) ? data.watchlist : [],
      history: Array.isArray(data.history) ? data.history : [],
      favorites: Array.isArray(data.favorites) ? data.favorites : [],
    }
  } catch {
    return null
  }
}

export async function registerWithFirebase(
  username: string,
  email: string,
  password: string
): Promise<FirestoreUserProfile> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Auth is not configured.')
  try {
    const { createUserWithEmailAndPassword, updateProfile } = await import('firebase/auth')
    const cred = await createUserWithEmailAndPassword(client.auth, email, password)
    await updateProfile(cred.user, { displayName: username })
    return await ensureUserDocument(cred.user, { username })
  } catch (err) {
    throw formatAuthError(err, 'Registration failed.')
  }
}

export async function loginWithFirebase(email: string, password: string): Promise<FirestoreUserProfile> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Auth is not configured.')
  try {
    const { signInWithEmailAndPassword } = await import('firebase/auth')
    const cred = await signInWithEmailAndPassword(client.auth, email, password)
    return await ensureUserDocument(cred.user)
  } catch (err) {
    throw formatAuthError(err, 'Sign-in failed.')
  }
}

export async function signInWithGoogleFirebase(): Promise<FirestoreUserProfile> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Google Sign-In is not configured.')
  try {
    const { signInWithPopup } = await import('firebase/auth')
    const cred = await signInWithPopup(client.auth, client.googleProvider)
    return await ensureUserDocument(cred.user)
  } catch (err) {
    throw formatAuthError(err, 'Google Sign-In failed.')
  }
}

export async function logoutFirebase(): Promise<void> {
  if (!isFirebaseConfigured) return
  const client = await getFirebaseClient()
  if (!client) return
  const { signOut } = await import('firebase/auth')
  await signOut(client.auth)
}

export async function sendResetPasswordEmailFirebase(email: string): Promise<void> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Auth is not configured.')
  try {
    const { sendPasswordResetEmail } = await import('firebase/auth')
    await sendPasswordResetEmail(client.auth, email, {
      url: `${window.location.origin}/reset-password`,
      handleCodeInApp: false,
    })
  } catch (err) {
    throw formatAuthError(err, 'Failed to send reset link.')
  }
}

export async function verifyResetCodeFirebase(oobCode: string): Promise<string> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Auth is not configured.')
  const { verifyPasswordResetCode } = await import('firebase/auth')
  return verifyPasswordResetCode(client.auth, oobCode)
}

export async function confirmResetPasswordFirebase(oobCode: string, newPassword: string): Promise<void> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Auth is not configured.')
  try {
    const { confirmPasswordReset } = await import('firebase/auth')
    await confirmPasswordReset(client.auth, oobCode, newPassword)
  } catch (err) {
    throw formatAuthError(err, 'Failed to reset password.')
  }
}

export async function updatePasswordFirebase(currentPassword: string, newPassword: string): Promise<void> {
  const client = await getFirebaseClient()
  if (!client?.auth.currentUser || !client.auth.currentUser.email) {
    throw new Error('Sign in with an email account to update your password.')
  }
  try {
    const { EmailAuthProvider, reauthenticateWithCredential, updatePassword } = await import('firebase/auth')
    const cred = EmailAuthProvider.credential(client.auth.currentUser.email, currentPassword)
    await reauthenticateWithCredential(client.auth.currentUser, cred)
    await updatePassword(client.auth.currentUser, newPassword)
  } catch (err) {
    throw formatAuthError(err, 'Failed to update password.')
  }
}

export async function syncProfileToFirebase(
  userId: string,
  updates: { username?: string; avatar?: string | null }
): Promise<void> {
  if (!isFirebaseConfigured) return
  try {
    const client = await getFirebaseClient()
    if (!client) return
    const { doc, setDoc } = await import('firebase/firestore')
    await setDoc(doc(client.db, 'users', userId), updates, { merge: true })
  } catch {
    // Non-fatal background sync
  }
}

export async function syncWatchlistToFirebase(
  userId: string,
  animeId: number,
  action: 'add' | 'remove'
): Promise<void> {
  if (!isFirebaseConfigured) return
  try {
    const client = await getFirebaseClient()
    if (!client) return
    const { doc, getDoc, updateDoc } = await import('firebase/firestore')
    const ref = doc(client.db, 'users', userId)
    const snap = await getDoc(ref)
    if (!snap.exists()) return
    const current = Array.isArray(snap.data().watchlist) ? (snap.data().watchlist as FirestoreWatchlistItem[]) : []
    let updated: FirestoreWatchlistItem[]
    if (action === 'add') {
      if (current.some((item) => Number(item.animeId) === animeId)) return
      updated = [...current, { animeId, addedAt: new Date() }]
    } else {
      updated = current.filter((item) => Number(item.animeId) !== animeId)
    }
    await updateDoc(ref, { watchlist: updated })
  } catch {
    // Non-fatal background sync
  }
}

export async function syncFavoriteToFirebase(
  userId: string,
  animeId: number,
  action: 'add' | 'remove'
): Promise<void> {
  if (!isFirebaseConfigured) return
  try {
    const client = await getFirebaseClient()
    if (!client) return
    const { doc, getDoc, updateDoc } = await import('firebase/firestore')
    const ref = doc(client.db, 'users', userId)
    const snap = await getDoc(ref)
    if (!snap.exists()) return
    const current = Array.isArray(snap.data().favorites) ? (snap.data().favorites as FirestoreFavoriteItem[]) : []
    let updated: FirestoreFavoriteItem[]
    if (action === 'add') {
      if (current.some((item) => Number(item.animeId) === animeId)) return
      updated = [...current, { animeId, addedAt: new Date() }]
    } else {
      updated = current.filter((item) => Number(item.animeId) !== animeId)
    }
    await updateDoc(ref, { favorites: updated })
  } catch {
    // Non-fatal background sync
  }
}

export async function syncHistoryToFirebase(
  userId: string,
  entry: {
    animeId: number
    episodeId: number
    progress: number
    timestamp: number
    animeTitle?: string
  }
): Promise<void> {
  if (!isFirebaseConfigured) return
  try {
    const client = await getFirebaseClient()
    if (!client) return
    const { doc, getDoc, updateDoc } = await import('firebase/firestore')
    const ref = doc(client.db, 'users', userId)
    const snap = await getDoc(ref)
    if (!snap.exists()) return
    const current = Array.isArray(snap.data().history) ? (snap.data().history as FirestoreHistoryItem[]) : []
    const existingIndex = current.findIndex((i) => Number(i.animeId) === entry.animeId)
    const item: FirestoreHistoryItem = {
      animeId: entry.animeId,
      episodeId: entry.episodeId,
      progress: entry.progress,
      timestamp: entry.timestamp,
      lastWatched: new Date(),
      animeSlug: `anilist::${entry.animeId}`,
      ...(entry.animeTitle ? { animeTitle: entry.animeTitle } : {}),
    }
    const updated = [...current]
    if (existingIndex >= 0) {
      updated[existingIndex] = { ...updated[existingIndex], ...item }
    } else {
      updated.unshift(item)
    }
    await updateDoc(ref, { history: updated.slice(0, 100) })
  } catch {
    // Non-fatal background sync
  }
}

export async function removeHistoryFromFirebase(userId: string, animeId: number): Promise<void> {
  if (!isFirebaseConfigured) return
  try {
    const client = await getFirebaseClient()
    if (!client) return
    const { doc, getDoc, updateDoc } = await import('firebase/firestore')
    const ref = doc(client.db, 'users', userId)
    const snap = await getDoc(ref)
    if (!snap.exists()) return
    const current = Array.isArray(snap.data().history) ? (snap.data().history as FirestoreHistoryItem[]) : []
    await updateDoc(ref, { history: current.filter((i) => Number(i.animeId) !== animeId) })
  } catch {
    // Non-fatal
  }
}
