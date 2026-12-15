'use client'

import { useEffect, useRef, useState } from 'react'
import {
  BarChart3,
  BookmarkCheck,
  CheckCircle2,
  Crown,
  Globe,
  Lock,
  MessageSquare,
  Pin,
  Send,
  Sparkles,
  ThumbsUp,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react'
import { getAvatar } from '@/lib/avatars'
import {
  EXPOSURE_TAGS,
  PARTY_LIMITS,
  type ExposureMark,
  type ExposureTag,
  type PartyControlMode,
  type PartyMessage,
  type PartyPeer,
  type PartyPoll,
  type PartyRoomState,
} from '@/lib/party/protocol'
import { cn } from '@/lib/utils'

function formatTimestamp(sec: number): string {
  const s = Math.max(0, Math.floor(sec))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
}

export interface PartyDrawerProps {
  room: PartyRoomState
  selfPeerId: string
  isHost: boolean
  canControl: boolean
  connected: boolean
  peers: PartyPeer[]
  messages: PartyMessage[]
  sceneMarks: ExposureMark[]
  activePoll: PartyPoll | null
  readyCheckId: string | null
  currentTimeSec: number
  exposureEnabled: boolean
  onToggleExposure: () => void
  onSendChat: (text: string) => void
  onSendStamp: (text: string, tag: ExposureTag, videoTimeSec: number) => void
  onReactStamp: (markId: string) => void
  onSeekTo: (sec: number) => void
  onStartReadyCheck: () => void
  onAckReadyCheck: (ready: boolean) => void
  onCreatePoll: (question: string, options: string[]) => void
  onVotePoll: (pollId: string, optionIndex: number) => void
  onClosePoll: (pollId: string) => void
  onUpdateSettings: (settings: { controlMode?: PartyControlMode; isPublic?: boolean }) => void
  onKickPeer: (peerId: string) => void
  onTransferHost: (peerId: string) => void
}

export function PartyDrawer({
  room,
  selfPeerId,
  isHost,
  canControl,
  connected,
  peers,
  messages,
  sceneMarks,
  activePoll,
  readyCheckId,
  currentTimeSec,
  exposureEnabled,
  onToggleExposure,
  onSendChat,
  onSendStamp,
  onReactStamp,
  onSeekTo,
  onStartReadyCheck,
  onAckReadyCheck,
  onCreatePoll,
  onVotePoll,
  onClosePoll,
  onUpdateSettings,
  onKickPeer,
  onTransferHost,
}: PartyDrawerProps) {
  const [tab, setTab] = useState<'chat' | 'marks' | 'roster'>('chat')
  const [draft, setDraft] = useState('')
  const [pinToTimestamp, setPinToTimestamp] = useState(false)
  const [stampTag, setStampTag] = useState<ExposureTag>('peak')
  const [pollFormOpen, setPollFormOpen] = useState(false)
  const [pollQuestion, setPollQuestion] = useState('')
  const [pollOptA, setPollOptA] = useState('Sub')
  const [pollOptB, setPollOptB] = useState('Dub')

  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (tab !== 'chat' || !scrollRef.current) return
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight
  }, [messages.length, tab])

  const selfPeer = peers.find((p) => p.peerId === selfPeerId)
  const readyCount = peers.filter((p) => p.ready).length

  const handleSubmitMessage = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = draft.trim()
    if (!clean || !connected) return
    if (pinToTimestamp) {
      onSendStamp(clean.slice(0, PARTY_LIMITS.MAX_SCENE_NOTE_LEN), stampTag, currentTimeSec)
      setPinToTimestamp(false)
    } else {
      onSendChat(clean.slice(0, PARTY_LIMITS.MAX_CHAT_LEN))
    }
    setDraft('')
  }

  const handleCreatePoll = (e: React.FormEvent) => {
    e.preventDefault()
    const q = pollQuestion.trim()
    const opts = [pollOptA.trim(), pollOptB.trim()].filter(Boolean)
    if (!q || opts.length < 2) return
    onCreatePoll(q, opts)
    setPollQuestion('')
    setPollFormOpen(false)
  }

  const totalVotes = activePoll ? Object.keys(activePoll.votes).length : 0
  const myVote = activePoll ? activePoll.votes[selfPeerId] : undefined

  return (
    <section
      aria-label="Screening room controls and chat"
      className="flex h-[560px] flex-col overflow-hidden rounded-lg border border-rule bg-ink-1 lg:h-[calc(100dvh-9rem)] lg:max-h-[720px]"
    >
      {/* Header strip */}
      <div className="flex items-center justify-between border-b border-rule px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <span
            className={cn('size-2 rounded-full', connected ? 'bg-blueline peg-live' : 'bg-destructive')}
            aria-hidden
          />
          <span className="font-condensed text-sm uppercase tracking-wider text-paper">
            {`Room · ${peers.length} watching`}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleExposure}
          aria-pressed={exposureEnabled}
          title="Toggle timed cel danmaku notes over the video"
          className={cn(
            'press flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs',
            exposureEnabled
              ? 'border-blueline/60 bg-blueline/15 text-paper'
              : 'border-rule text-graphite hover:text-paper'
          )}
        >
          <Sparkles className="size-3" aria-hidden />
          Exposure Notes
        </button>
      </div>

      {/* Tabs */}
      <div role="tablist" aria-label="Room sections" className="grid grid-cols-3 border-b border-rule bg-ink-0/40">
        {[
          { id: 'chat' as const, label: 'Chat', icon: MessageSquare },
          { id: 'marks' as const, label: `Marks (${sceneMarks.length})`, icon: Pin },
          { id: 'roster' as const, label: `Roster (${peers.length})`, icon: Users },
        ].map(({ id, label, icon: Icon }) => {
          const active = tab === id
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(id)}
              className={cn(
                'relative flex h-10 items-center justify-center gap-1.5 text-xs font-medium transition-colors',
                active ? 'text-paper' : 'text-graphite hover:text-paper'
              )}
            >
              <Icon className="size-3.5" aria-hidden />
              <span>{label}</span>
              {active ? <span className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-blueline" /> : null}
            </button>
          )
        })}
      </div>

      {/* Ready Check Banner */}
      {readyCheckId ? (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-2 border-b border-blueline/40 bg-blueline/10 px-3.5 py-2.5"
        >
          <div className="min-w-0">
            <p className="font-condensed text-xs uppercase tracking-wider text-blueline">Animator Ready Check</p>
            <p className="text-xs text-paper tabular">{`${readyCount} / ${peers.length} synced on the peg bar`}</p>
          </div>
          <button
            type="button"
            onClick={() => onAckReadyCheck(!selfPeer?.ready)}
            className={cn(
              'press flex h-8 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs font-medium',
              selfPeer?.ready
                ? 'border border-blueline bg-ink-0 text-blueline'
                : 'bg-blueline text-[var(--on-blueline)]'
            )}
          >
            <CheckCircle2 className="size-3.5" aria-hidden />
            {selfPeer?.ready ? 'Ready' : "I'm Ready"}
          </button>
        </div>
      ) : null}

      {/* Active Poll Card */}
      {activePoll ? (
        <div className="flex flex-col gap-2 border-b border-rule bg-ink-0/30 px-3.5 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-medium text-paper">{activePoll.question}</p>
            {isHost && !activePoll.closed ? (
              <button
                type="button"
                onClick={() => onClosePoll(activePoll.id)}
                className="shrink-0 text-[11px] text-graphite hover:text-paper"
              >
                End poll
              </button>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            {activePoll.options.map((opt, idx) => {
              const count = Object.values(activePoll.votes).filter((v) => v === idx).length
              const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0
              const picked = myVote === idx
              return (
                <button
                  key={`${activePoll.id}-${idx}`}
                  type="button"
                  disabled={activePoll.closed}
                  onClick={() => onVotePoll(activePoll.id, idx)}
                  className={cn(
                    'press relative flex h-8 items-center justify-between overflow-hidden rounded border px-2.5 text-xs',
                    picked ? 'border-blueline text-paper' : 'border-rule text-graphite hover:text-paper'
                  )}
                >
                  <span
                    className="pointer-events-none absolute inset-y-0 left-0 bg-blueline/15 transition-[width] duration-300"
                    style={{ width: `${pct}%` }}
                  />
                  <span className="relative z-10 truncate font-medium">{opt}</span>
                  <span className="relative z-10 tabular">{`${pct}% (${count})`}</span>
                </button>
              )
            })}
          </div>
        </div>
      ) : null}

      {/* Tab Content */}
      {tab === 'chat' ? (
        <>
          <div ref={scrollRef} data-lenis-prevent className="flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-3.5">
            {messages.length === 0 ? (
              <p className="py-8 text-center text-xs text-graphite">
                Light table is quiet. Say hello or pin a timestamped Exposure Note below.
              </p>
            ) : null}
            {messages.map((m) => {
              if (m.kind === 'system') {
                return (
                  <p key={m.id} className="text-center font-condensed text-xs uppercase tracking-wider text-graphite">
                    {m.text}
                  </p>
                )
              }
              const av = getAvatar(m.avatarId)
              return (
                <div key={m.id} className="flex items-start gap-2.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={av.url} alt="" className="mt-0.5 size-7 shrink-0 rounded-full border border-rule object-cover" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-medium text-paper">{m.name}</span>
                      {m.isHost ? (
                        <span className="inline-flex items-center gap-0.5 rounded bg-blueline/15 px-1.5 py-0.5 font-condensed text-[10px] uppercase tracking-wider text-blueline">
                          Host
                        </span>
                      ) : null}
                      {m.kind === 'stamp' && typeof m.videoTimeSec === 'number' ? (
                        <button
                          type="button"
                          disabled={!canControl}
                          onClick={() => canControl && onSeekTo(m.videoTimeSec!)}
                          className="inline-flex items-center gap-1 rounded border border-blueline/40 bg-blueline/10 px-1.5 py-0.5 font-condensed text-[10px] uppercase tracking-wider text-blueline tabular disabled:cursor-default"
                        >
                          <Pin className="size-2.5" aria-hidden />
                          {`${m.stampTag || 'note'} @ ${formatTimestamp(m.videoTimeSec)}`}
                        </button>
                      ) : null}
                    </div>
                    <p className="mt-0.5 break-words text-sm leading-snug text-paper/90">{m.text}</p>
                  </div>
                </div>
              )
            })}
          </div>

          <form onSubmit={handleSubmitMessage} className="flex flex-col gap-2 border-t border-rule bg-ink-0/40 p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={pinToTimestamp}
                onClick={() => setPinToTimestamp((p) => !p)}
                className={cn(
                  'press flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs tabular',
                  pinToTimestamp
                    ? 'border-blueline bg-blueline/15 text-blueline'
                    : 'border-rule text-graphite hover:text-paper'
                )}
              >
                <Pin className="size-3" aria-hidden />
                {pinToTimestamp ? `Pin @ ${formatTimestamp(currentTimeSec)}` : 'Pin to frame'}
              </button>
              {pinToTimestamp
                ? EXPOSURE_TAGS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setStampTag(t.id)}
                      className={cn(
                        'press h-7 rounded-full border px-2 font-condensed text-[11px] uppercase tracking-wider',
                        stampTag === t.id ? 'border-blueline bg-blueline text-[var(--on-blueline)]' : 'border-rule text-graphite'
                      )}
                    >
                      {t.label}
                    </button>
                  ))
                : null}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={draft}
                disabled={!connected}
                maxLength={pinToTimestamp ? PARTY_LIMITS.MAX_SCENE_NOTE_LEN : PARTY_LIMITS.MAX_CHAT_LEN}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  pinToTimestamp
                    ? `Drop a cel note at ${formatTimestamp(currentTimeSec)}...`
                    : 'Message the screening room...'
                }
                aria-label="Screening room message"
                className="h-10 min-w-0 flex-1 rounded-md border border-rule bg-ink-0 px-3 text-sm text-paper placeholder:text-graphite focus:border-blueline focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={!connected || !draft.trim()}
                aria-label="Send message"
                className="press flex size-10 shrink-0 items-center justify-center rounded-md bg-blueline text-[var(--on-blueline)] disabled:opacity-40"
              >
                <Send className="size-4" aria-hidden />
              </button>
            </div>
          </form>
        </>
      ) : null}

      {tab === 'marks' ? (
        <div data-lenis-prevent className="flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-3.5">
          {sceneMarks.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <BookmarkCheck className="size-6 text-graphite" aria-hidden />
              <p className="text-xs text-graphite">
                No Exposure Notes pinned yet. Toggle &ldquo;Pin to frame&rdquo; in Chat to anchor reactions to scenes.
              </p>
            </div>
          ) : null}
          {sceneMarks.map((mark) => {
            const av = getAvatar(mark.avatarId)
            return (
              <div key={mark.id} className="flex items-start gap-2.5 rounded-md border border-rule bg-ink-0/40 p-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={av.url} alt="" className="mt-0.5 size-7 shrink-0 rounded-full object-cover" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!canControl}
                        onClick={() => canControl && onSeekTo(mark.videoTimeSec)}
                        className="rounded border border-blueline/40 bg-blueline/10 px-1.5 py-0.5 font-condensed text-xs text-blueline tabular disabled:opacity-75"
                      >
                        {formatTimestamp(mark.videoTimeSec)}
                      </button>
                      <span className="font-condensed text-[11px] uppercase tracking-wider text-graphite">{mark.tag}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onReactStamp(mark.id)}
                      aria-label={`React to note by ${mark.name}`}
                      className="press flex items-center gap-1 rounded border border-rule px-1.5 py-0.5 text-xs text-graphite hover:border-blueline hover:text-paper tabular"
                    >
                      <ThumbsUp className="size-3" aria-hidden />
                      {mark.reactions}
                    </button>
                  </div>
                  <p className="mt-1 text-sm text-paper">{mark.text}</p>
                  <p className="mt-0.5 text-[11px] text-graphite">{mark.name}</p>
                </div>
              </div>
            )
          })}
        </div>
      ) : null}

      {tab === 'roster' ? (
        <div data-lenis-prevent className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-3.5">
          {isHost ? (
            <div className="flex flex-col gap-2 rounded-md border border-rule bg-ink-0/40 p-3">
              <p className="font-condensed text-xs uppercase tracking-wider text-graphite">Host Controls</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ controlMode: room.controlMode === 'host' ? 'open' : 'host' })
                  }
                  className="press flex h-9 items-center justify-center gap-1.5 rounded-md border border-rule bg-ink-1 px-2 text-xs text-paper"
                >
                  {room.controlMode === 'open' ? <Users className="size-3.5 text-blueline" /> : <Lock className="size-3.5" />}
                  {room.controlMode === 'open' ? 'Open Table' : 'Host Only'}
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ isPublic: !room.isPublic })}
                  className="press flex h-9 items-center justify-center gap-1.5 rounded-md border border-rule bg-ink-1 px-2 text-xs text-paper"
                >
                  {room.isPublic ? <Globe className="size-3.5 text-blueline" /> : <Lock className="size-3.5" />}
                  {room.isPublic ? 'Public Room' : 'Private Invite'}
                </button>
                <button
                  type="button"
                  onClick={onStartReadyCheck}
                  className="press flex h-9 items-center justify-center gap-1.5 rounded-md border border-rule bg-ink-1 px-2 text-xs text-paper hover:border-blueline"
                >
                  <UserCheck className="size-3.5 text-blueline" aria-hidden />
                  Ready Check
                </button>
                <button
                  type="button"
                  onClick={() => setPollFormOpen((v) => !v)}
                  className="press flex h-9 items-center justify-center gap-1.5 rounded-md border border-rule bg-ink-1 px-2 text-xs text-paper hover:border-blueline"
                >
                  <BarChart3 className="size-3.5 text-blueline" aria-hidden />
                  Quick Poll
                </button>
              </div>

              {pollFormOpen ? (
                <form onSubmit={handleCreatePoll} className="mt-1 flex flex-col gap-2 border-t border-rule pt-2">
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setPollQuestion('Sub or Dub for this screening?')
                        setPollOptA('Sub')
                        setPollOptB('Dub')
                      }}
                      className="rounded border border-rule px-2 py-0.5 text-[11px] text-graphite hover:text-paper"
                    >
                      Sub vs Dub
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPollQuestion('Watch the next episode right after?')
                        setPollOptA('Yes, queue next EP')
                        setPollOptB('Break here')
                      }}
                      className="rounded border border-rule px-2 py-0.5 text-[11px] text-graphite hover:text-paper"
                    >
                      Queue Next EP
                    </button>
                  </div>
                  <input
                    value={pollQuestion}
                    onChange={(e) => setPollQuestion(e.target.value)}
                    placeholder="Ask the room..."
                    className="h-8 rounded border border-rule bg-ink-1 px-2.5 text-xs text-paper"
                  />
                  <div className="grid grid-cols-2 gap-1.5">
                    <input
                      value={pollOptA}
                      onChange={(e) => setPollOptA(e.target.value)}
                      placeholder="Option A"
                      className="h-8 rounded border border-rule bg-ink-1 px-2.5 text-xs text-paper"
                    />
                    <input
                      value={pollOptB}
                      onChange={(e) => setPollOptB(e.target.value)}
                      placeholder="Option B"
                      className="h-8 rounded border border-rule bg-ink-1 px-2.5 text-xs text-paper"
                    />
                  </div>
                  <button type="submit" className="press h-8 rounded bg-blueline text-xs font-medium text-[var(--on-blueline)]">
                    Launch Poll
                  </button>
                </form>
              ) : null}
            </div>
          ) : null}

          <div className="space-y-2">
            {peers.map((p) => {
              const av = getAvatar(p.avatarId)
              const driftAbs = typeof p.driftMs === 'number' ? Math.abs(p.driftMs) / 1000 : 0
              return (
                <div
                  key={p.peerId}
                  className="flex items-center justify-between gap-2 rounded-md border border-rule bg-ink-0/30 px-2.5 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="relative shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={av.url} alt="" className="size-8 rounded-full border border-rule object-cover" />
                      {p.ready ? (
                        <span
                          title="Ready"
                          className="absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border border-ink-1 bg-blueline"
                        />
                      ) : null}
                    </div>
                    <div className="min-w-0">
                      <p className="flex items-center gap-1 truncate text-sm font-medium text-paper">
                        {p.name}
                        {p.peerId === selfPeerId ? <span className="text-xs text-graphite">(you)</span> : null}
                      </p>
                      <p className="text-[11px] text-graphite tabular">
                        {p.isHost ? 'Host' : `Guest · ±${driftAbs.toFixed(2)}s`}
                      </p>
                    </div>
                  </div>
                  {isHost && p.peerId !== selfPeerId ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        title={`Make ${p.name} host`}
                        aria-label={`Make ${p.name} host`}
                        onClick={() => onTransferHost(p.peerId)}
                        className="press flex size-8 items-center justify-center rounded border border-rule text-graphite hover:border-blueline hover:text-paper"
                      >
                        <Crown className="size-3.5" aria-hidden />
                      </button>
                      <button
                        type="button"
                        title={`Remove ${p.name}`}
                        aria-label={`Remove ${p.name}`}
                        onClick={() => onKickPeer(p.peerId)}
                        className="press flex size-8 items-center justify-center rounded border border-rule text-graphite hover:border-destructive hover:text-destructive"
                      >
                        <UserMinus className="size-3.5" aria-hidden />
                      </button>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
    </section>
  )
}
