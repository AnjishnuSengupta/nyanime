'use client'

import type { Timestamp } from 'firebase/firestore'
import { getFirebaseClient, isFirebaseConfigured } from './firebase'

export interface FirestoreComment {
  id: string
  userId: string
  username: string
  avatar?: string
  text: string
  createdAt: Date
  likes: string[]
  parentCommentId?: string | null
}

interface RawCommentDoc {
  userId: string
  username: string
  avatar?: string
  text: string
  createdAt: Timestamp | null
  likes?: string[]
  parentCommentId?: string | null
}

function toComment(id: string, data: RawCommentDoc): FirestoreComment {
  return {
    id,
    userId: data.userId,
    username: data.username,
    avatar: data.avatar,
    text: data.text,
    createdAt: data.createdAt ? data.createdAt.toDate() : new Date(),
    likes: Array.isArray(data.likes) ? data.likes : [],
    parentCommentId: data.parentCommentId ?? null,
  }
}

export function subscribeTopLevelComments(
  animeId: number,
  callback: (comments: FirestoreComment[]) => void,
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
        where('parentCommentId', '==', null),
        orderBy('createdAt', 'desc')
      )
      unsub = onSnapshot(
        q,
        (snapshot) => {
          callback(snapshot.docs.map((d) => toComment(d.id, d.data() as RawCommentDoc)))
        },
        (err) => onError?.(err)
      )
    } catch (err) {
      onError?.(err instanceof Error ? err : new Error('Failed to load comments'))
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
  callback: (replies: FirestoreComment[]) => void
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
      unsub = onSnapshot(q, (snapshot) => {
        callback(snapshot.docs.map((d) => toComment(d.id, d.data() as RawCommentDoc)))
      })
    } catch {
      // ignore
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
  parentCommentId: string | null = null
): Promise<void> {
  const client = await getFirebaseClient()
  if (!client) return
  const { addDoc, collection, serverTimestamp } = await import('firebase/firestore')
  await addDoc(collection(client.db, 'comments', String(animeId), 'items'), {
    userId,
    username,
    avatar: avatar || null,
    text: text.trim(),
    createdAt: serverTimestamp(),
    likes: [],
    parentCommentId,
  })
}

export async function deleteFirestoreComment(animeId: number, commentId: string): Promise<void> {
  const client = await getFirebaseClient()
  if (!client) return
  const { deleteDoc, doc } = await import('firebase/firestore')
  await deleteDoc(doc(client.db, 'comments', String(animeId), 'items', commentId))
}

export async function toggleFirestoreCommentLike(
  animeId: number,
  commentId: string,
  userId: string,
  currentlyLiked: boolean
): Promise<void> {
  const client = await getFirebaseClient()
  if (!client) return
  const { arrayRemove, arrayUnion, doc, updateDoc } = await import('firebase/firestore')
  await updateDoc(doc(client.db, 'comments', String(animeId), 'items', commentId), {
    likes: currentlyLiked ? arrayRemove(userId) : arrayUnion(userId),
  })
}
