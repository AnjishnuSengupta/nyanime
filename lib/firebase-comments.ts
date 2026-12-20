'use client'

import type { Timestamp } from 'firebase/firestore'
import { validateCommentSpam } from './comment-guard'
import { validateEmailPolicy } from './email-guard'
import { getFirebaseClient, isFirebaseConfigured } from './firebase'

export interface FirestoreComment {
  id: string
  userId: string
  username: string
  avatar?: string | null
  text: string
  createdAt: Date
  likes: string[]
  parentCommentId?: string | null
}

interface RawCommentDoc {
  userId: string
  username: string
  avatar?: string | null
  text: string
  createdAt: Timestamp | null
  likes?: string[]
  parentCommentId?: string | null
}

function toComment(id: string, data: RawCommentDoc): FirestoreComment {
  return {
    id,
    userId: data.userId,
    username: data.username || 'Animator',
    avatar: data.avatar ?? null,
    text: data.text,
    createdAt: data.createdAt ? data.createdAt.toDate() : new Date(),
    likes: Array.isArray(data.likes) ? data.likes : [],
    parentCommentId: data.parentCommentId ?? null,
  }
}

export function formatFirestoreCommentError(err: unknown, fallback: string): Error {
  const e = err as { code?: string; message?: string }
  switch (e?.code) {
    case 'permission-denied':
      return new Error('Permission denied. Please sign in again to continue.')
    case 'unauthenticated':
      return new Error('Please sign in with your account to participate.')
    case 'failed-precondition':
      return new Error('Firestore index is building. Please try again in a moment.')
    case 'unavailable':
      return new Error('Firestore is temporarily unreachable. Check your connection.')
    default:
      return e instanceof Error ? e : new Error(e?.message || fallback)
  }
}

export function subscribeTopLevelComments(
  animeId: number,
  callback: (comments: FirestoreComment[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!isFirebaseConfigured) {
    onError?.(new Error('Cloud comments are unavailable because Firebase is not configured.'))
    return () => {}
  }
  let unsub: (() => void) | null = null
  let cancelled = false

  void (async () => {
    try {
      const client = await getFirebaseClient()
      if (!client || cancelled) return
      const { collection, onSnapshot, orderBy, query, where } = await import('firebase/firestore')
      if (cancelled) return
      const q = query(
        collection(client.db, 'comments', String(animeId), 'items'),
        where('parentCommentId', '==', null),
        orderBy('createdAt', 'desc')
      )
      unsub = onSnapshot(
        q,
        (snapshot) => {
          callback(snapshot.docs.map((d) => toComment(d.id, d.data() as RawCommentDoc)))
        },
        (err) => onError?.(formatFirestoreCommentError(err, 'Failed to load comments.'))
      )
    } catch (err) {
      onError?.(formatFirestoreCommentError(err, 'Failed to load comments.'))
    }
  })()

  return () => {
    cancelled = true
    unsub?.()
  }
}

export function subscribeCommentReplies(
  animeId: number,
  parentCommentId: string,
  callback: (replies: FirestoreComment[]) => void,
  onError?: (err: Error) => void
): () => void {
  if (!isFirebaseConfigured) return () => {}
  let unsub: (() => void) | null = null
  let cancelled = false

  void (async () => {
    try {
      const client = await getFirebaseClient()
      if (!client || cancelled) return
      const { collection, onSnapshot, orderBy, query, where } = await import('firebase/firestore')
      if (cancelled) return
      const q = query(
        collection(client.db, 'comments', String(animeId), 'items'),
        where('parentCommentId', '==', parentCommentId),
        orderBy('createdAt', 'asc')
      )
      unsub = onSnapshot(
        q,
        (snapshot) => {
          callback(snapshot.docs.map((d) => toComment(d.id, d.data() as RawCommentDoc)))
        },
        (err) => onError?.(formatFirestoreCommentError(err, 'Failed to load replies.'))
      )
    } catch (err) {
      onError?.(formatFirestoreCommentError(err, 'Failed to load replies.'))
    }
  })()

  return () => {
    cancelled = true
    unsub?.()
  }
}

export async function postFirestoreComment(
  animeId: number,
  userId: string,
  username: string,
  avatar: string | undefined,
  text: string,
  parentCommentId: string | null = null,
  opts?: { honeypot?: string; lastText?: string | null; lastPostedAt?: number | null },
): Promise<void> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Firestore is not configured.')
  const currentUser = client.auth.currentUser
  const authUid = currentUser?.uid
  if (!authUid) throw new Error('Please sign in with your account to post a comment.')

  if (currentUser.email) {
    const emailCheck = validateEmailPolicy(currentUser.email)
    if (!emailCheck.ok && (emailCheck.code === 'blocked_email' || emailCheck.code === 'disposable_domain')) {
      throw new Error('Your account is not permitted to post comments.')
    }
  }

  const spamCheck = validateCommentSpam(text, opts)
  if (!spamCheck.ok) {
    throw new Error(spamCheck.reason)
  }
  const cleanText = spamCheck.text
  const cleanName = (username || currentUser.displayName || 'Animator').trim().slice(0, 100) || 'Animator'

  const { addDoc, collection, serverTimestamp } = await import('firebase/firestore')
  try {
    await addDoc(collection(client.db, 'comments', String(animeId), 'items'), {
      userId: authUid || userId,
      username: cleanName,
      avatar: avatar || null,
      text: cleanText,
      createdAt: serverTimestamp(),
      likes: [],
      parentCommentId,
    })
  } catch (err) {
    throw formatFirestoreCommentError(err, 'Failed to post comment.')
  }
}

export async function deleteFirestoreComment(animeId: number, commentId: string): Promise<void> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Firestore is not configured.')
  if (!client.auth.currentUser?.uid) {
    throw new Error('Please sign in with your account to delete this comment.')
  }
  const { deleteDoc, doc } = await import('firebase/firestore')
  try {
    await deleteDoc(doc(client.db, 'comments', String(animeId), 'items', commentId))
  } catch (err) {
    throw formatFirestoreCommentError(err, 'Failed to delete comment.')
  }
}

export async function toggleFirestoreCommentLike(
  animeId: number,
  commentId: string,
  _userId: string,
  currentlyLiked: boolean
): Promise<void> {
  const client = await getFirebaseClient()
  if (!client) throw new Error('Firebase Firestore is not configured.')
  const authUid = client.auth.currentUser?.uid
  if (!authUid) {
    throw new Error('Please sign in with your account to like comments.')
  }
  const { arrayRemove, arrayUnion, doc, updateDoc } = await import('firebase/firestore')
  try {
    await updateDoc(doc(client.db, 'comments', String(animeId), 'items', commentId), {
      likes: currentlyLiked ? arrayRemove(authUid) : arrayUnion(authUid),
    })
  } catch (err) {
    throw formatFirestoreCommentError(err, 'Failed to update like.')
  }
}
