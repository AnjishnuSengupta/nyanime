'use client'

import type { User } from 'firebase/auth'
import type { Timestamp } from 'firebase/firestore'
import { AVATARS } from './avatars'
import { validateEmailPolicy } from './email-guard'
import { getFirebaseClient, isFirebaseConfigured } from './firebase'
import {
  buildCanonicalHistoryItem,
  historyRecordMatchesTarget,
  isPlaceholderTitle,
  pruneTombstones,
  upsertTombstone,
  type HistoryTombstone,
  type RawCloudHistoryRecord,
  type WatchCategory,
} from './history-sync'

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
  anilistId?: number
  malId?: number
  episodeId: number
  progress: number
  timestamp: number
  watchTime?: number
  duration?: number
  totalEpisodes?: number
  category?: WatchCategory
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
  historyTombstones: HistoryTombstone[]
  historyClearedAt: number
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
      historyTombstones: [],
      historyClearedAt: 0,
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
    historyTombstones: pruneTombstones(data.historyTombstones),
    historyClearedAt: typeof data.historyClearedAt === 'number' && Number.isFinite(data.historyClearedAt) ? data.historyClearedAt : 0,
  }
}

function parseProfileSnapshot(userId: string, data: Record<string, unknown>): FirestoreUserProfile {
  const createdAtRaw = data.createdAt as { toDate?: () => Date } | undefined
  return {
    id: userId,
    username: typeof data.username === 'string' && data.username ? data.username : 'Animator',
    email: typeof data.email === 'string' ? data.email : '',
    avatar: (typeof data.avatar === 'string' ? data.avatar : null) ?? null,
    createdAt: createdAtRaw?.toDate ? createdAtRaw.toDate() : new Date(),
    watchlist: Array.isArray(data.watchlist) ? (data.watchlist as FirestoreWatchlistItem[]) : [],
    history: Array.isArray(data.history) ? (data.history as FirestoreHistoryItem[]) : [],
    favorites: Array.isArray(data.favorites) ? (data.favorites as FirestoreFavoriteItem[]) : [],
    historyTombstones: pruneTombstones(data.historyTombstones),
    historyClearedAt: typeof data.historyClearedAt === 'number' && Number.isFinite(data.historyClearedAt) ? data.historyClearedAt : 0,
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
    return parseProfileSnapshot(userId, snap.data() as Record<string, unknown>)
  } catch {
    return null
  }
}

export async function subscribeUserDocument(
  userId: string,
  onProfile: (profile: FirestoreUserProfile) => void,
  onError?: (err: unknown) => void,
): Promise<() => void> {
  if (!isFirebaseConfigured) return () => {}
  const client = await getFirebaseClient()
  if (!client) return () => {}
  const { doc, onSnapshot } = await import('firebase/firestore')
  const ref = doc(client.db, 'users', userId)
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) return
      onProfile(parseProfileSnapshot(userId, snap.data() as Record<string, unknown>))
    },
    (err) => {
      onError?.(err)
    },
  )
}

export async function registerWithFirebase(
  username: string,
  email: string,
  password: string
): Promise<FirestoreUserProfile> {
  const emailCheck = validateEmailPolicy(email)
  if (!emailCheck.ok) throw new Error(emailCheck.reason)
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Auth is not configured.')
  try {
    const { createUserWithEmailAndPassword, sendEmailVerification, updateProfile } = await import('firebase/auth')
    const cred = await createUserWithEmailAndPassword(client.auth, emailCheck.normalized, password)
    await updateProfile(cred.user, { displayName: username })
    void sendEmailVerification(cred.user, {
      url: `${window.location.origin}/verify-email`,
      handleCodeInApp: false,
    }).catch(() => {})
    return await ensureUserDocument(cred.user, { username })
  } catch (err) {
    throw formatAuthError(err, 'Registration failed.')
  }
}

export async function loginWithFirebase(email: string, password: string): Promise<FirestoreUserProfile> {
  const emailCheck = validateEmailPolicy(email)
  if (!emailCheck.ok) throw new Error(emailCheck.reason)
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Auth is not configured.')
  try {
    const { signInWithEmailAndPassword } = await import('firebase/auth')
    const cred = await signInWithEmailAndPassword(client.auth, emailCheck.normalized, password)
    return await ensureUserDocument(cred.user)
  } catch (err) {
    throw formatAuthError(err, 'Sign-in failed.')
  }
}

export async function signInWithGoogleFirebase(): Promise<FirestoreUserProfile> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Google Sign-In is not configured.')
  try {
    const { signInWithPopup, signOut } = await import('firebase/auth')
    const cred = await signInWithPopup(client.auth, client.googleProvider)
    if (cred.user.email) {
      const emailCheck = validateEmailPolicy(cred.user.email)
      if (!emailCheck.ok) {
        await signOut(client.auth).catch(() => {})
        throw new Error(emailCheck.reason)
      }
    }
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
  const emailCheck = validateEmailPolicy(email)
  if (!emailCheck.ok) throw new Error(emailCheck.reason)
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Auth is not configured.')
  try {
    const { sendPasswordResetEmail } = await import('firebase/auth')
    await sendPasswordResetEmail(client.auth, emailCheck.normalized, {
      url: `${window.location.origin}/reset-password`,
      handleCodeInApp: false,
    })
  } catch (err) {
    throw formatAuthError(err, 'Failed to send reset link.')
  }
}

export async function sendVerificationEmailFirebase(): Promise<void> {
  const client = await getFirebaseClient()
  if (!client?.auth.currentUser) {
    throw new Error('Sign in first to request a verification email.')
  }
  try {
    const { sendEmailVerification } = await import('firebase/auth')
    await sendEmailVerification(client.auth.currentUser, {
      url: `${window.location.origin}/verify-email`,
      handleCodeInApp: false,
    })
  } catch (err) {
    throw formatAuthError(err, 'Unable to send verification email.')
  }
}

export async function verifyEmailCodeFirebase(oobCode: string): Promise<boolean> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Auth is not configured.')
  const { applyActionCode } = await import('firebase/auth')
  await applyActionCode(client.auth, oobCode)
  if (client.auth.currentUser) {
    await client.auth.currentUser.reload().catch(() => {})
    return Boolean(client.auth.currentUser.emailVerified)
  }
  return true
}

export async function refreshEmailVerifiedFirebase(): Promise<boolean> {
  const client = await getFirebaseClient()
  if (!client?.auth.currentUser) return false
  await client.auth.currentUser.reload()
  return Boolean(client.auth.currentUser.emailVerified)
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
    const { doc, getDoc, setDoc } = await import('firebase/firestore')
    const ref = doc(client.db, 'users', userId)
    const snap = await getDoc(ref)
    const current =
      snap.exists() && Array.isArray(snap.data().watchlist)
        ? (snap.data().watchlist as FirestoreWatchlistItem[])
        : []
    let updated: FirestoreWatchlistItem[]
    if (action === 'add') {
      if (current.some((item) => Number(item.animeId) === animeId)) return
      updated = [...current, { animeId, addedAt: new Date() }]
    } else {
      updated = current.filter((item) => Number(item.animeId) !== animeId)
    }
    await setDoc(ref, { watchlist: updated }, { merge: true })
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
    const { doc, getDoc, setDoc } = await import('firebase/firestore')
    const ref = doc(client.db, 'users', userId)
    const snap = await getDoc(ref)
    const current =
      snap.exists() && Array.isArray(snap.data().favorites)
        ? (snap.data().favorites as FirestoreFavoriteItem[])
        : []
    let updated: FirestoreFavoriteItem[]
    if (action === 'add') {
      if (current.some((item) => Number(item.animeId) === animeId)) return
      updated = [...current, { animeId, addedAt: new Date() }]
    } else {
      updated = current.filter((item) => Number(item.animeId) !== animeId)
    }
    await setDoc(ref, { favorites: updated }, { merge: true })
  } catch {
    // Non-fatal background sync
  }
}

export interface HistorySyncPayload {
  animeId: number
  anilistId?: number
  malId?: number
  episodeId: number
  progress: number
  timestamp: number
  watchTime?: number
  duration?: number
  totalEpisodes?: number
  category?: WatchCategory
  animeTitle?: string
  lastWatched?: Date
}

export async function syncHistoryBatchToFirebase(
  userId: string,
  entries: HistorySyncPayload[]
): Promise<void> {
  if (!isFirebaseConfigured || !entries.length) return
  try {
    const client = await getFirebaseClient()
    if (!client) return
    const { doc, getDoc, setDoc } = await import('firebase/firestore')
    const ref = doc(client.db, 'users', userId)
    const snap = await getDoc(ref)
    const current =
      snap.exists() && Array.isArray(snap.data().history)
        ? ([...snap.data().history] as FirestoreHistoryItem[])
        : []
    let tombstones = snap.exists() ? pruneTombstones(snap.data().historyTombstones) : []

    let working = current
    for (const entry of entries) {
      const anilistId = entry.anilistId || entry.animeId
      const canonical = buildCanonicalHistoryItem({
        animeId: anilistId,
        anilistId,
        malId: entry.malId,
        animeSlug: `anilist::${anilistId}`,
        animeTitle: entry.animeTitle || '',
        episodeId: entry.episodeId,
        progress: entry.progress,
        watchTime: entry.watchTime ?? entry.timestamp,
        duration: entry.duration ?? 0,
        totalEpisodes: entry.totalEpisodes ?? 0,
        category: entry.category ?? 'sub',
        lastWatched: entry.lastWatched ?? new Date(),
      })

      const target = {
        animeId: canonical.animeId,
        anilistId: canonical.anilistId,
        malId: canonical.malId,
        animeSlug: canonical.animeSlug,
        animeTitle: canonical.animeTitle,
      }
      const matching = working.filter((i) => historyRecordMatchesTarget(i, target))
      working = working.filter((i) => !historyRecordMatchesTarget(i, target))
      const entryMs = (entry.lastWatched ?? new Date()).getTime()
      tombstones = tombstones.filter(
        (t) => !(historyRecordMatchesTarget(t as unknown as RawCloudHistoryRecord, target) && entryMs > t.deletedAt),
      )
      const existing = matching[0]

      if (existing) {
        const preservedTitle = !isPlaceholderTitle(canonical.animeTitle)
          ? canonical.animeTitle
          : !isPlaceholderTitle(existing.animeTitle)
            ? existing.animeTitle
            : canonical.animeTitle || existing.animeTitle || ''
        working.unshift({
          ...existing,
          ...canonical,
          ...(preservedTitle ? { animeTitle: preservedTitle } : {}),
          ...(existing.malId && !canonical.malId ? { malId: existing.malId } : {}),
          ...(existing.totalEpisodes && !canonical.totalEpisodes
            ? { totalEpisodes: existing.totalEpisodes }
            : {}),
          ...(existing.duration && !canonical.duration ? { duration: existing.duration } : {}),
        })
      } else {
        working.unshift({
          ...canonical,
          ...(isPlaceholderTitle(canonical.animeTitle) ? { animeTitle: '' } : {}),
        })
      }
    }

    await setDoc(ref, { history: working.slice(0, 100), historyTombstones: tombstones }, { merge: true })
  } catch (err) {
    console.warn('[syncHistoryBatchToFirebase] failed:', err)
  }
}

export async function syncHistoryToFirebase(
  userId: string,
  entry: HistorySyncPayload
): Promise<void> {
  await syncHistoryBatchToFirebase(userId, [entry])
}

export async function removeHistoryFromFirebase(
  userId: string,
  animeId: number,
  extra?: { malId?: number; animeSlug?: string; animeTitle?: string }
): Promise<void> {
  if (!isFirebaseConfigured) return
  try {
    const client = await getFirebaseClient()
    if (!client) return
    const { doc, getDoc, updateDoc } = await import('firebase/firestore')
    const ref = doc(client.db, 'users', userId)
    const snap = await getDoc(ref)
    if (!snap.exists()) return
    const data = snap.data()
    const current = Array.isArray(data.history) ? (data.history as FirestoreHistoryItem[]) : []
    const target = {
      animeId,
      anilistId: animeId,
      malId: extra?.malId,
      animeSlug: extra?.animeSlug ?? `anilist::${animeId}`,
      animeTitle: extra?.animeTitle,
    }
    const next = current.filter((i) => !historyRecordMatchesTarget(i, target))
    const nextTombstones = upsertTombstone(data.historyTombstones, target, Date.now())
    await updateDoc(ref, { history: next, historyTombstones: nextTombstones })
  } catch (err) {
    console.warn('[removeHistoryFromFirebase] failed:', err)
  }
}

export async function clearHistoryInFirebase(userId: string): Promise<void> {
  if (!isFirebaseConfigured) return
  try {
    const client = await getFirebaseClient()
    if (!client) return
    const { doc, setDoc } = await import('firebase/firestore')
    await setDoc(
      doc(client.db, 'users', userId),
      { history: [], historyTombstones: [], historyClearedAt: Date.now() },
      { merge: true },
    )
  } catch (err) {
    console.warn('[clearHistoryInFirebase] failed:', err)
  }
}
