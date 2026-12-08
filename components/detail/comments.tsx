'use client'

import { useEffect, useState } from 'react'
import { CornerDownRight, Heart, MessageSquare, Send, Trash2 } from 'lucide-react'
import { SectionHeading } from '@/components/cel/motifs'
import { useNow } from '@/hooks/use-client-env'
import { getAvatar } from '@/lib/avatars'
import { isFirebaseConfigured } from '@/lib/firebase'
import {
  deleteFirestoreComment,
  postFirestoreComment,
  subscribeCommentReplies,
  subscribeTopLevelComments,
  toggleFirestoreCommentLike,
  type FirestoreComment,
} from '@/lib/firebase-comments'
import { useUserState, userActions, type CommentItem } from '@/lib/user-store'
import { cn } from '@/lib/utils'

function formatRelative(ts: number, now: number) {
  if (!now || ts === 0) return 'Studio note'
  const mins = Math.max(1, Math.floor((now - ts) / 60_000))
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs}h ago`
  return `${Math.floor(hrs / 24)}d ago`
}

const SEEDED: CommentItem[] = [
  {
    id: 'seed-1',
    author: 'Key Animator #04',
    avatar: '3',
    text: 'The background art and keyframe timing in the first episode set the whole tone right away.',
    createdAt: 0,
    replies: [
      {
        id: 'seed-1-r1',
        author: 'Compositor #12',
        avatar: '11',
        text: 'Agreed, the lighting pass on the night scenes is unusually clean.',
        createdAt: 0,
      },
    ],
  },
]

function FirestoreReplyList({ animeId, parentId }: { animeId: number; parentId: string }) {
  const now = useNow()
  const [replies, setReplies] = useState<FirestoreComment[]>([])

  useEffect(() => {
    const unsub = subscribeCommentReplies(animeId, parentId, setReplies)
    return () => unsub()
  }, [animeId, parentId])

  if (replies.length === 0) return null

  return (
    <ul className="ml-12 flex flex-col gap-3 border-l border-rule pl-4">
      {replies.map((rep) => {
        const av = getAvatar(Number(rep.avatar) || 0)
        return (
          <li key={rep.id} className="flex items-start gap-2.5 pt-1">
            <span
              lang="ja"
              className="flex size-7 shrink-0 items-center justify-center rounded border border-rule text-sm font-bold text-paper"
              style={{ backgroundColor: `${av.tint}22` }}
            >
              {av.kanji}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="text-sm font-medium text-paper">{rep.username}</span>
                <span className="text-sm text-graphite tabular">{formatRelative(rep.createdAt.getTime(), now)}</span>
              </div>
              <p className="mt-0.5 text-sm leading-relaxed text-paper/90">{rep.text}</p>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export function CommentsSection({ animeId }: { animeId: number }) {
  const state = useUserState()
  const now = useNow()
  const localComments = state.comments[animeId] ?? []

  const [cloudComments, setCloudComments] = useState<FirestoreComment[]>([])
  const [cloudReady, setCloudReady] = useState(false)
  const [text, setText] = useState('')
  const [replyTo, setReplyTo] = useState<string | null>(null)
  const [replyText, setReplyText] = useState('')
  const [expanded, setExpanded] = useState<Record<string, boolean>>({ 'seed-1': true })

  useEffect(() => {
    if (!isFirebaseConfigured) return
    const unsub = subscribeTopLevelComments(
      animeId,
      (list) => {
        setCloudComments(list)
        setCloudReady(true)
      },
      () => setCloudReady(false)
    )
    return () => unsub()
  }, [animeId])

  const useCloud = isFirebaseConfigured && cloudReady && Boolean(state.user.uid)
  const uid = state.user.uid

  const submitTop = async () => {
    const clean = text.trim()
    if (!clean) return
    setText('')
    if (isFirebaseConfigured && uid) {
      await postFirestoreComment(animeId, uid, state.user.name, String(state.user.avatarId), clean, null).catch(() => {
        userActions.addComment(animeId, clean)
      })
    } else {
      userActions.addComment(animeId, clean)
    }
  }

  const submitReply = async (parentId: string) => {
    const clean = replyText.trim()
    if (!clean) return
    setReplyText('')
    setReplyTo(null)
    setExpanded((e) => ({ ...e, [parentId]: true }))
    if (isFirebaseConfigured && uid && !parentId.startsWith('seed-')) {
      await postFirestoreComment(animeId, uid, state.user.name, String(state.user.avatarId), clean, parentId).catch(() => {
        userActions.addComment(animeId, clean, parentId)
      })
    } else {
      userActions.addComment(animeId, clean, parentId)
    }
  }

  const combinedLocal = [...localComments, ...SEEDED]
  const totalCount = (cloudReady ? cloudComments.length : 0) + combinedLocal.length

  return (
    <div className="flex flex-col gap-6">
      <SectionHeading eyebrow="Notes" title={`Comments (${totalCount})`} />

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void submitTop()
        }}
        className="flex gap-3"
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              e.preventDefault()
              void submitTop()
            }
          }}
          placeholder="Add a note on the exposure sheet"
          aria-label="Write a comment"
          className="h-12 flex-1 rounded-md border border-rule bg-ink-1 px-4 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
        />
        <button
          type="submit"
          disabled={!text.trim()}
          className="press flex h-12 items-center gap-2 rounded-md bg-blueline px-5 font-medium text-[var(--on-blueline)] disabled:opacity-40"
        >
          <Send className="size-4" aria-hidden />
          Post
        </button>
      </form>

      <ul className="flex flex-col divide-y divide-rule rounded-lg border border-rule bg-ink-1">
        {cloudReady
          ? cloudComments.map((c) => {
              const av = getAvatar(Number(c.avatar) || 0)
              const isOpen = Boolean(expanded[c.id])
              const liked = Boolean(uid && c.likes.includes(uid))
              const isAuthor = Boolean(uid && c.userId === uid)
              return (
                <li key={c.id} className="flex flex-col gap-3 p-4">
                  <div className="flex items-start gap-3">
                    <span
                      lang="ja"
                      className="flex size-9 shrink-0 items-center justify-center rounded-md border border-rule text-sm font-bold text-paper"
                      style={{ backgroundColor: `${av.tint}22`, borderColor: `${av.tint}55` }}
                    >
                      {av.kanji}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="text-sm font-medium text-paper">{c.username}</span>
                        <span className="text-sm text-graphite tabular">{formatRelative(c.createdAt.getTime(), now)}</span>
                      </div>
                      <p className="mt-1 text-base leading-relaxed text-paper/90">{c.text}</p>
                      <div className="mt-2 flex items-center gap-4">
                        <button
                          type="button"
                          disabled={!useCloud}
                          onClick={() => uid && void toggleFirestoreCommentLike(animeId, c.id, uid, liked)}
                          className={cn(
                            'flex items-center gap-1 text-sm',
                            liked ? 'text-blueline' : 'text-graphite hover:text-blueline',
                            !useCloud && 'opacity-50'
                          )}
                        >
                          <Heart className={cn('size-3.5', liked && 'fill-current')} aria-hidden />
                          {c.likes.length > 0 ? c.likes.length : 'Like'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setReplyTo((r) => (r === c.id ? null : c.id))}
                          className="flex items-center gap-1 text-sm text-graphite hover:text-blueline"
                        >
                          <CornerDownRight className="size-3.5" aria-hidden />
                          Reply
                        </button>
                        <button
                          type="button"
                          onClick={() => setExpanded((e) => ({ ...e, [c.id]: !isOpen }))}
                          aria-expanded={isOpen}
                          className="flex items-center gap-1 text-sm text-graphite hover:text-paper"
                        >
                          <MessageSquare className="size-3.5" aria-hidden />
                          {isOpen ? 'Hide replies' : 'Replies'}
                        </button>
                        {isAuthor ? (
                          <button
                            type="button"
                            onClick={() => void deleteFirestoreComment(animeId, c.id)}
                            aria-label="Delete comment"
                            className="flex items-center gap-1 text-sm text-graphite hover:text-destructive"
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                            Delete
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {replyTo === c.id ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        void submitReply(c.id)
                      }}
                      className="ml-12 flex gap-2"
                    >
                      <input
                        autoFocus
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            if (e.nativeEvent.isComposing || e.keyCode === 229) return
                            e.preventDefault()
                            void submitReply(c.id)
                          }
                        }}
                        placeholder="Write a reply"
                        aria-label="Write a reply"
                        className="h-11 flex-1 rounded-md border border-rule bg-ink-0 px-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="press h-11 rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)]"
                      >
                        Reply
                      </button>
                    </form>
                  ) : null}

                  {isOpen ? <FirestoreReplyList animeId={animeId} parentId={c.id} /> : null}
                </li>
              )
            })
          : null}

        {combinedLocal.map((c) => {
          const av = getAvatar(Number(c.avatar) || 0)
          const isOpen = Boolean(expanded[c.id])
          return (
            <li key={c.id} className="flex flex-col gap-3 p-4">
              <div className="flex items-start gap-3">
                <span
                  lang="ja"
                  className="flex size-9 shrink-0 items-center justify-center rounded-md border border-rule text-sm font-bold text-paper"
                  style={{ backgroundColor: `${av.tint}22`, borderColor: `${av.tint}55` }}
                >
                  {av.kanji}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-medium text-paper">{c.author}</span>
                    <span className="text-sm text-graphite tabular">{formatRelative(c.createdAt, now)}</span>
                  </div>
                  <p className="mt-1 text-base leading-relaxed text-paper/90">{c.text}</p>
                  <div className="mt-2 flex items-center gap-4">
                    {!c.id.startsWith('seed-') ? (
                      <button
                        type="button"
                        onClick={() => setReplyTo((r) => (r === c.id ? null : c.id))}
                        className="flex items-center gap-1 text-sm text-graphite hover:text-blueline"
                      >
                        <CornerDownRight className="size-3.5" aria-hidden />
                        Reply
                      </button>
                    ) : null}
                    {c.replies.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setExpanded((e) => ({ ...e, [c.id]: !isOpen }))}
                        aria-expanded={isOpen}
                        className="flex items-center gap-1 text-sm text-graphite hover:text-paper"
                      >
                        <MessageSquare className="size-3.5" aria-hidden />
                        {isOpen ? 'Hide replies' : `${c.replies.length} ${c.replies.length === 1 ? 'reply' : 'replies'}`}
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>

              {replyTo === c.id ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void submitReply(c.id)
                  }}
                  className="ml-12 flex gap-2"
                >
                  <input
                    autoFocus
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        e.preventDefault()
                        void submitReply(c.id)
                      }
                    }}
                    placeholder="Write a reply"
                    aria-label="Write a reply"
                    className="h-11 flex-1 rounded-md border border-rule bg-ink-0 px-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="press h-11 rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)]"
                  >
                    Reply
                  </button>
                </form>
              ) : null}

              {c.replies.length > 0 ? (
                <div
                  className={cn(
                    'ml-12 grid transition-[grid-template-rows] duration-300 ease-[var(--ease-out)]',
                    isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                  )}
                >
                  <ul className="flex flex-col gap-3 overflow-hidden border-l border-rule pl-4">
                    {c.replies.map((rep) => {
                      const rav = getAvatar(Number(rep.avatar) || 0)
                      return (
                        <li key={rep.id} className="flex items-start gap-2.5 pt-1">
                          <span
                            lang="ja"
                            className="flex size-7 shrink-0 items-center justify-center rounded border border-rule text-sm font-bold text-paper"
                            style={{ backgroundColor: `${rav.tint}22` }}
                          >
                            {rav.kanji}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-2">
                              <span className="text-sm font-medium text-paper">{rep.author}</span>
                              <span className="text-sm text-graphite tabular">{formatRelative(rep.createdAt, now)}</span>
                            </div>
                            <p className="mt-0.5 text-sm leading-relaxed text-paper/90">{rep.text}</p>
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
