'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Heart, MessageSquare, Reply, Send, Trash2 } from 'lucide-react'
import { useUserState } from '@/lib/user-store'
import { resolveAvatar } from '@/lib/avatars'
import { AvatarBadge } from '@/components/ui/avatar-badge'
import { getFirebaseClient, isFirebaseConfigured } from '@/lib/firebase'
import {
  deleteFirestoreComment,
  postFirestoreComment,
  subscribeCommentReplies,
  subscribeTopLevelComments,
  toggleFirestoreCommentLike,
  type FirestoreComment,
} from '@/lib/firebase-comments'
import { cn } from '@/lib/utils'

function formatCommentTime(date: Date): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000))
  if (diffSec < 60) return 'Just now'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`
  return date.toLocaleDateString()
}

function ReplyThread({
  animeId,
  parentCommentId,
  currentUid,
  onLike,
  onDelete,
}: {
  animeId: number
  parentCommentId: string
  currentUid?: string
  onLike: (commentId: string, currentlyLiked: boolean) => Promise<void>
  onDelete: (commentId: string) => Promise<void>
}) {
  const [replies, setReplies] = useState<FirestoreComment[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const unsub = subscribeCommentReplies(
      animeId,
      parentCommentId,
      (rows) => {
        setReplies(rows)
        setError(null)
      },
      (err) => setError(err.message),
    )
    return unsub
  }, [animeId, parentCommentId])

  if (error) {
    return <p className="mt-2 border-l border-rule pl-4 text-xs text-destructive">{error}</p>
  }

  if (replies.length === 0) return null

  return (
    <div className="mt-3 flex flex-col gap-3 border-l border-rule pl-4">
      {replies.map((rep) => {
        const liked = Boolean(currentUid && rep.likes.includes(currentUid))
        const isOwn = Boolean(currentUid && rep.userId === currentUid)
        return (
          <div key={rep.id} className="flex gap-2.5 text-sm">
            <AvatarBadge
              avatar={rep.avatar}
              seed={rep.username}
              alt={rep.username}
              className="mt-0.5 size-6 text-[10px]"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <span className="font-medium text-paper">{rep.username}</span>
                  <span className="text-xs text-graphite">{formatCommentTime(rep.createdAt)}</span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => void onLike(rep.id, liked)}
                    className={cn(
                      'flex items-center gap-1 text-xs transition-colors',
                      liked ? 'text-blueline' : 'text-graphite hover:text-paper',
                    )}
                    aria-label={liked ? 'Unlike reply' : 'Like reply'}
                  >
                    <Heart className={cn('size-3', liked && 'fill-current')} aria-hidden />
                    {rep.likes.length}
                  </button>
                  {isOwn ? (
                    <button
                      type="button"
                      onClick={() => void onDelete(rep.id)}
                      className="text-graphite transition-colors hover:text-destructive"
                      aria-label="Delete reply"
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                    </button>
                  ) : null}
                </div>
              </div>
              <p className="mt-0.5 whitespace-pre-wrap text-paper/85">{rep.text}</p>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function CommentsSection({ animeId }: { animeId: number }) {
  const state = useUserState()
  const [body, setBody] = useState('')
  const [replyFor, setReplyFor] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')
  const [honeypot, setHoneypot] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [replySubmitting, setReplySubmitting] = useState(false)
  const [lastComment, setLastComment] = useState<{ text: string; at: number } | null>(null)
  const [loading, setLoading] = useState(isFirebaseConfigured)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [comments, setComments] = useState<FirestoreComment[]>([])
  const [firebaseUid, setFirebaseUid] = useState<string | undefined>(state.user.uid)

  // Keep actual Firebase Auth UID synced so Firestore rule checks always reflect true session state
  useEffect(() => {
    if (!isFirebaseConfigured) return
    let active = true
    let unsub: (() => void) | undefined
    void (async () => {
      const [client, { onAuthStateChanged }] = await Promise.all([
        getFirebaseClient(),
        import('firebase/auth'),
      ])
      if (!client || !active) return
      setFirebaseUid(client.auth.currentUser?.uid)
      unsub = onAuthStateChanged(client.auth, (user) => {
        if (active) setFirebaseUid(user?.uid)
      })
    })()
    return () => {
      active = false
      unsub?.()
    }
  }, [])

  // Real-time public Firestore subscription (available to all visitors)
  useEffect(() => {
    if (!isFirebaseConfigured) {
      setLoading(false)
      setLoadError('Cloud comments require Firebase configuration.')
      return
    }
    setLoading(true)
    setLoadError(null)
    const unsub = subscribeTopLevelComments(
      animeId,
      (rows) => {
        setComments(rows)
        setLoading(false)
        setLoadError(null)
      },
      (err) => {
        setLoading(false)
        setLoadError(err.message)
      },
    )
    return unsub
  }, [animeId, reloadNonce])

  const activeUid = firebaseUid
  const canPost = Boolean(isFirebaseConfigured && activeUid)
  const userAvatar = resolveAvatar(state.user.photoUrl || state.user.avatarId, state.user.name)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const clean = body.trim()
    if (!clean || submitting) return
    if (!activeUid) {
      setActionError('Sign in with your account to post a comment.')
      return
    }
    setSubmitting(true)
    setActionError(null)
    try {
      await postFirestoreComment(animeId, activeUid, state.user.name, userAvatar.url, clean, null, {
        honeypot,
        lastText: lastComment?.text ?? null,
        lastPostedAt: lastComment?.at ?? null,
      })
      setLastComment({ text: clean, at: Date.now() })
      setBody('')
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to post comment.')
    } finally {
      setSubmitting(false)
    }
  }

  const submitReply = async (e: React.FormEvent, parentId: string) => {
    e.preventDefault()
    const clean = replyText.trim()
    if (!clean || replySubmitting) return
    if (!activeUid) {
      setActionError('Sign in with your account to reply.')
      return
    }
    setReplySubmitting(true)
    setActionError(null)
    try {
      await postFirestoreComment(animeId, activeUid, state.user.name, userAvatar.url, clean, parentId, {
        honeypot,
        lastText: lastComment?.text ?? null,
        lastPostedAt: lastComment?.at ?? null,
      })
      setLastComment({ text: clean, at: Date.now() })
      setReplyText('')
      setReplyFor(null)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to post reply.')
    } finally {
      setReplySubmitting(false)
    }
  }

  const handleLike = async (commentId: string, currentlyLiked: boolean) => {
    if (!activeUid) {
      setActionError('Sign in to like comments.')
      return
    }
    setActionError(null)
    try {
      await toggleFirestoreCommentLike(animeId, commentId, activeUid, currentlyLiked)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update like.')
    }
  }

  const handleDelete = async (commentId: string) => {
    if (!activeUid) return
    setActionError(null)
    try {
      await deleteFirestoreComment(animeId, commentId)
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete comment.')
    }
  }

  return (
    <section id="comments" aria-label="Comments" className="flex scroll-mt-32 flex-col gap-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <MessageSquare className="size-4 text-blueline" aria-hidden />
          <h2 className="font-expanded text-xl font-extrabold md:text-2xl">
            {loading ? 'Comments' : `Comments (${comments.length})`}
          </h2>
        </div>
        <span className="text-sm text-graphite">
          {canPost
            ? `Signed in as ${state.user.name} · synced via Cloud Firestore`
            : 'Public Firestore discussion · Sign in to comment'}
        </span>
      </div>

      {canPost && state.user.emailVerified === false ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blueline/30 bg-blueline/10 px-4 py-2.5 text-sm text-paper">
          <span>Please verify your email address to help keep NyAnime spam-free.</span>
          <Link href="/verify-email" className="font-medium text-blueline hover:underline">
            Verify email
          </Link>
        </div>
      ) : null}

      {canPost ? (
        <form onSubmit={submit} className="relative flex flex-col gap-3 rounded-lg border border-rule bg-ink-1 p-4">
          <div aria-hidden="true" className="pointer-events-none absolute -left-[9999px] h-0 w-0 overflow-hidden">
            <label htmlFor="comment-website">Website</label>
            <input
              id="comment-website"
              type="text"
              name="website"
              tabIndex={-1}
              autoComplete="off"
              value={honeypot}
              onChange={(e) => setHoneypot(e.target.value)}
            />
          </div>
          <div className="flex items-start gap-3">
            <AvatarBadge
              avatar={userAvatar.url}
              seed={state.user.name}
              alt={state.user.name}
              className="mt-0.5 size-9"
            />
            <div className="flex flex-1 flex-col gap-2">
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                rows={2}
                maxLength={2000}
                placeholder="Share a note on direction, pacing, or episode highlights..."
                aria-label="Write a comment"
                className="w-full resize-none rounded-md border border-rule bg-ink-0 p-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
              />
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-graphite tabular">{`${body.trim().length}/2000`}</span>
                <button
                  type="submit"
                  disabled={!body.trim() || submitting}
                  className="press flex h-10 items-center gap-2 rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)] disabled:opacity-40"
                >
                  <Send className="size-4" aria-hidden />
                  {submitting ? 'Posting...' : 'Post comment'}
                </button>
              </div>
            </div>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rule bg-ink-1 px-4 py-3.5">
          <p className="text-sm text-graphite">
            Sign in with Google or email to post comments, reply to threads, and like notes.
          </p>
          <Link
            href="/signin"
            className="press flex h-10 items-center rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)]"
          >
            Sign in to comment
          </Link>
        </div>
      )}

      {actionError ? (
        <div className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-sm text-destructive">
          <span>{actionError}</span>
          {!activeUid ? (
            <Link href="/signin" className="font-medium underline">
              Sign in
            </Link>
          ) : null}
        </div>
      ) : null}

      {loadError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rule bg-ink-1 px-4 py-4 text-sm text-graphite">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
            className="press rounded-md border border-rule px-3 py-1.5 text-xs font-medium text-paper hover:border-blueline"
          >
            Retry
          </button>
        </div>
      ) : loading ? (
        <div className="flex flex-col gap-3">
          {[0, 1].map((idx) => (
            <div key={idx} className="h-20 animate-pulse rounded-lg border border-rule bg-ink-1" />
          ))}
        </div>
      ) : comments.length === 0 ? (
        <div className="rounded-lg border border-rule bg-ink-1 px-5 py-8 text-center">
          <p className="text-sm font-medium text-paper">No comments yet for this anime.</p>
          <p className="mt-1 text-sm text-graphite">Be the first viewer to leave an episode note.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          {comments.map((c) => {
            const liked = Boolean(activeUid && c.likes.includes(activeUid))
            const isOwn = Boolean(activeUid && c.userId === activeUid)

            return (
              <article key={c.id} className="rounded-lg border border-rule bg-ink-1 p-4">
                <div className="flex gap-3">
                  <AvatarBadge
                    avatar={c.avatar}
                    seed={c.username}
                    alt={c.username}
                    className="size-9"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-2">
                        <span className="text-sm font-medium text-paper">{c.username}</span>
                        <span className="text-xs text-graphite">{formatCommentTime(c.createdAt)}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => void handleLike(c.id, liked)}
                          className={cn(
                            'flex items-center gap-1 text-xs transition-colors',
                            liked ? 'text-blueline' : 'text-graphite hover:text-paper',
                          )}
                          aria-label={liked ? 'Unlike comment' : 'Like comment'}
                        >
                          <Heart className={cn('size-3.5', liked && 'fill-current')} aria-hidden />
                          {c.likes.length}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (!activeUid) {
                              setActionError('Sign in to reply to comments.')
                              return
                            }
                            setReplyFor(replyFor === c.id ? null : c.id)
                          }}
                          className="flex items-center gap-1 text-xs text-graphite hover:text-blueline"
                        >
                          <Reply className="size-3.5" aria-hidden />
                          Reply
                        </button>
                        {isOwn ? (
                          <button
                            type="button"
                            onClick={() => void handleDelete(c.id)}
                            className="text-graphite transition-colors hover:text-destructive"
                            aria-label="Delete comment"
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                          </button>
                        ) : null}
                      </div>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-paper/90">{c.text}</p>

                    <ReplyThread
                      animeId={animeId}
                      parentCommentId={c.id}
                      currentUid={activeUid}
                      onLike={handleLike}
                      onDelete={handleDelete}
                    />

                    {replyFor === c.id ? (
                      <form onSubmit={(e) => void submitReply(e, c.id)} className="mt-3 flex gap-2">
                        <input
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          maxLength={2000}
                          placeholder={`Reply to ${c.username}...`}
                          aria-label={`Reply to ${c.username}`}
                          className="h-10 flex-1 rounded-md border border-rule bg-ink-0 px-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={!replyText.trim() || replySubmitting}
                          className="press h-10 rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)] disabled:opacity-45"
                        >
                          {replySubmitting ? 'Sending...' : 'Reply'}
                        </button>
                      </form>
                    ) : null}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </section>
  )
}
