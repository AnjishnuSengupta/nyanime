'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Copy,
  Lock,
  Play,
  Radio,
  ShieldAlert,
  Users,
  Volume2,
} from 'lucide-react'
import { getAvatar, AVATARS } from '@/lib/avatars'
import { useUserState, userActions } from '@/lib/user-store'
import { useWatchParty } from '@/hooks/use-watch-party'
import { fetchPartyRoomSnapshot } from '@/lib/party/client'
import type { PartyBridgeAction, PartyPlayerBridge } from '@/lib/party/bridge'
import type { ExposureTag, PartyAudio, PartyRoomState } from '@/lib/party/protocol'
import { EXPOSURE_TAGS } from '@/lib/party/protocol'
import { computeTargetPlaybackTime, decideSyncAction, formatDriftStatus } from '@/lib/party/sync-engine'
import { PlayerShell } from '@/components/watch/player-shell'
import { PartyDrawer } from './party-drawer'
import { cn } from '@/lib/utils'

const QUICK_REACTIONS = EXPOSURE_TAGS.filter((t) => t.id !== 'note')

function formatCountdown(msRemaining: number): string {
  const sec = Math.max(0, Math.ceil(msRemaining / 1000))
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

export function PartyRoom({ roomId }: { roomId: string }) {
  const userState = useUserState()
  const [guestName, setGuestName] = useState('')
  const [guestAvatarId, setGuestAvatarId] = useState<number>(0)
  const [nameModalOpen, setNameModalOpen] = useState(false)
  const [initialRoom, setInitialRoom] = useState<PartyRoomState | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [copied, setCopied] = useState(false)
  const [exposureEnabled, setExposureEnabled] = useState(true)
  const [liveCurrentTime, setLiveCurrentTime] = useState(0)
  const [syncStatusLabel, setSyncStatusLabel] = useState('Connecting...')
  const [quickSentTag, setQuickSentTag] = useState<ExposureTag | null>(null)
  const quickTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => {
    return () => {
      if (quickTimerRef.current) clearTimeout(quickTimerRef.current)
    }
  }, [])
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const videoElRef = useRef<HTMLVideoElement | null>(null)
  const suppressOutgoingRef = useRef(false)
  const lastRemoteStateRef = useRef<PartyRoomState | null>(null)
  const clockOffsetRef = useRef(0)

  // Hydrate persistent guest identity if user isn't signed in
  useEffect(() => {
    if (userState.signedIn) {
      setGuestName(userState.user.name)
      setGuestAvatarId(userState.user.avatarId)
      return
    }
    try {
      const savedName = window.localStorage.getItem('nyanime.party.guestName')
      const savedAvatar = Number(window.localStorage.getItem('nyanime.party.guestAvatar') || '2')
      if (savedName) setGuestName(savedName)
      else setGuestName(`Guest ${Math.floor(100 + Math.random() * 899)}`)
      setGuestAvatarId(Number.isFinite(savedAvatar) ? savedAvatar : 2)
    } catch {
      setGuestName('Animator')
    }
  }, [userState.signedIn, userState.user.avatarId, userState.user.name])

  // Pre-fetch room snapshot cleanly before opening WebSocket
  useEffect(() => {
    let active = true
    fetchPartyRoomSnapshot(roomId)
      .then((snap) => {
        if (!active) return
        if (!snap?.room) setNotFound(true)
        else setInitialRoom(snap.room)
      })
      .catch(() => {
        if (active) setNotFound(true)
      })
    return () => {
      active = false
    }
  }, [roomId])

  const activeName = guestName || userState.user.name || 'Animator'
  const activeAvatar = userState.signedIn ? userState.user.avatarId : guestAvatarId

  const applyRoomSyncToVideo = useCallback(
    (targetRoom: PartyRoomState, reason?: string, actorPeerId?: string) => {
      lastRemoteStateRef.current = targetRoom

      // Keep local audio preference synced to room audio cleanly
      if (targetRoom.audio !== userState.playback.audio) {
        userActions.updatePlayback({ audio: targetRoom.audio })
      }

      const video = videoElRef.current
      if (!video) return

      const action = decideSyncAction(
        video.currentTime || 0,
        !video.paused,
        video.playbackRate || 1,
        targetRoom,
        Date.now(),
        clockOffsetRef.current,
        Number.isFinite(video.duration) ? video.duration : 0
      )

      setSyncStatusLabel(formatDriftStatus(action.driftSec, targetRoom.isPlaying, action.kind))
      if (action.kind === 'none') return

      // Skip re-applying our own instantaneous control echo unless >1.8s drift
      if (
        actorPeerId &&
        actorPeerId === selfPeerIdRef.current &&
        reason !== 'hello' &&
        Math.abs(action.driftSec) < 1.8
      ) {
        return
      }

      suppressOutgoingRef.current = true
      try {
        if (action.kind === 'seek') {
          try {
            video.currentTime = action.targetTimeSec
          } catch {
            // ignore seek while loading
          }
          if (targetRoom.isPlaying && video.paused) {
            video.play().catch(() => setAutoplayBlocked(true))
          } else if (!targetRoom.isPlaying && !video.paused) {
            video.pause()
          }
        } else if (action.kind === 'play') {
          if (Math.abs(action.driftSec) > 0.6) {
            try {
              video.currentTime = action.targetTimeSec
            } catch {}
          }
          video.playbackRate = action.targetRate
          video.play().catch(() => setAutoplayBlocked(true))
        } else if (action.kind === 'pause') {
          if (!video.paused) video.pause()
          if (Math.abs(action.driftSec) > 0.5) {
            try {
              video.currentTime = action.targetTimeSec
            } catch {}
          }
        } else if (action.kind === 'rate') {
          video.playbackRate = action.targetRate
        }
      } finally {
        setTimeout(() => {
          suppressOutgoingRef.current = false
        }, 350)
      }
    },
    [userState.playback.audio]
  )

  const selfPeerIdRef = useRef('')

  const party = useWatchParty({
    roomId,
    name: activeName,
    avatarId: activeAvatar,
    enabled: Boolean(initialRoom && !notFound && guestName),
    onStateSync: (nextRoom, reason, actorPeerId) => {
      applyRoomSyncToVideo(nextRoom, reason, actorPeerId)
    },
  })

  selfPeerIdRef.current = party.selfPeerId
  clockOffsetRef.current = party.clockOffsetMs
  const activeRoom = party.room ?? initialRoom

  // Periodic anti-drift check + countdown ticker (1200ms cadence, non-intrusive)
  useEffect(() => {
    if (!activeRoom) return
    const timer = setInterval(() => {
      setNowMs(Date.now())
      const video = videoElRef.current
      if (!video) return
      setLiveCurrentTime(video.currentTime || 0)

      if (!lastRemoteStateRef.current) return
      const state = lastRemoteStateRef.current
      const action = decideSyncAction(
        video.currentTime || 0,
        !video.paused,
        video.playbackRate || 1,
        state,
        Date.now(),
        clockOffsetRef.current,
        Number.isFinite(video.duration) ? video.duration : 0
      )
      setSyncStatusLabel(formatDriftStatus(action.driftSec, state.isPlaying, action.kind))
      party.reportDrift(action.driftSec)

      // Host doesn't get pulled back by own drift; guests auto-align cleanly
      if (!party.isHost && action.kind !== 'none') {
        applyRoomSyncToVideo(state, 'drift-tick')
      }
    }, 1200)
    return () => clearInterval(timer)
  }, [activeRoom, applyRoomSyncToVideo, party])

  const copyInviteLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // ignore clipboard errors
    }
  }

  const handleDismissAutoplayPrompt = useCallback(() => {
    const video = videoElRef.current
    setAutoplayBlocked(false)
    if (!video || !activeRoom) return
    const targetTime = computeTargetPlaybackTime(activeRoom, Date.now(), clockOffsetRef.current)
    suppressOutgoingRef.current = true
    try {
      video.currentTime = targetTime
    } catch {}
    video.play().catch(() => {})
    setTimeout(() => {
      suppressOutgoingRef.current = false
    }, 350)
  }, [activeRoom])

  const bridge: PartyPlayerBridge | undefined = useMemo(() => {
    if (!activeRoom) return undefined
    const emit = (
      action: PartyBridgeAction,
      opts: { basePositionSec: number; playbackRate?: number; episode?: number; audio?: PartyAudio }
    ) => {
      if (suppressOutgoingRef.current || !party.canControl) return
      party.sendControl(action, opts)
    }
    return {
      roomId,
      canControl: party.canControl,
      isHost: party.isHost,
      syncStatusLabel,
      autoplayBlocked,
      onDismissAutoplayPrompt: handleDismissAutoplayPrompt,
      exposureMarks: party.sceneMarks,
      exposureEnabled,
      onRegisterVideo: (video) => {
        videoElRef.current = video
        if (video && lastRemoteStateRef.current) {
          applyRoomSyncToVideo(lastRemoteStateRef.current, 'hello')
        }
      },
      onUserPlay: (t) => emit('play', { basePositionSec: t }),
      onUserPause: (t) => emit('pause', { basePositionSec: t }),
      onUserSeek: (t) => emit('seek', { basePositionSec: t }),
      onUserRateChange: (r) =>
        emit('rate', { basePositionSec: videoElRef.current?.currentTime || 0, playbackRate: r }),
      onUserAudioChange: (a) =>
        emit('audio', { basePositionSec: videoElRef.current?.currentTime || 0, audio: a }),
      onUserEpisodeAdvance: (ep) => emit('episode', { basePositionSec: 0, episode: ep }),
      onUserSkipIntro: (t) => emit('skip_intro', { basePositionSec: t }),
    }
  }, [
    activeRoom,
    applyRoomSyncToVideo,
    autoplayBlocked,
    exposureEnabled,
    handleDismissAutoplayPrompt,
    party,
    roomId,
    syncStatusLabel,
  ])

  if (notFound) {
    return (
      <div className="mx-auto flex min-h-[70dvh] max-w-xl flex-col items-center justify-center gap-4 px-4 text-center">
        <ShieldAlert className="size-10 text-graphite" aria-hidden />
        <h1 className="font-display text-2xl font-bold text-paper">Screening room not found</h1>
        <p className="text-sm text-graphite">
          This party link may have expired after 6 hours of inactivity or the room code is incorrect.
        </p>
        <div className="flex gap-3">
          <Link href="/party" className="press flex h-10 items-center rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)]">
            Browse Watch Party Lobby
          </Link>
          <Link href="/browse" className="press flex h-10 items-center rounded-md border border-rule px-4 text-sm text-paper">
            Browse Anime
          </Link>
        </div>
      </div>
    )
  }

  if (party.kickedReason) {
    return (
      <div className="mx-auto flex min-h-[70dvh] max-w-xl flex-col items-center justify-center gap-4 px-4 text-center">
        <Lock className="size-10 text-destructive" aria-hidden />
        <h1 className="font-display text-2xl font-bold text-paper">Disconnected from screening</h1>
        <p className="text-sm text-graphite">{party.kickedReason}</p>
        <Link href="/party" className="press flex h-10 items-center rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)]">
          Back to Party Lobby
        </Link>
      </div>
    )
  }

  if (!activeRoom || !bridge) {
    return (
      <div className="mx-auto max-w-[1536px] px-4 pb-10 pt-24 md:px-8">
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <div className="skeleton aspect-video w-full rounded-lg" />
          <div className="skeleton h-[540px] w-full rounded-lg" />
        </div>
      </div>
    )
  }

  const waitingScheduleMs =
    activeRoom.scheduledStartMs && activeRoom.scheduledStartMs > nowMs + clockOffsetRef.current
      ? activeRoom.scheduledStartMs - (nowMs + clockOffsetRef.current)
      : 0

  const currentAvatar = getAvatar(activeAvatar)

  return (
    <div className="mx-auto flex max-w-[1536px] flex-col gap-5 px-4 pb-10 pt-20 md:px-8 lg:pt-24">
      {/* Top Screening Room Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rule bg-ink-1 px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Link
            href="/party"
            className="press flex h-8 items-center gap-1.5 rounded-md border border-rule px-2.5 text-xs text-graphite hover:text-paper"
          >
            <ArrowLeft className="size-3.5" aria-hidden />
            Lobby
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-blueline/50 bg-blueline/10 px-2.5 py-1 font-condensed text-xs uppercase tracking-wider text-blueline">
            <Radio className="size-3.5" aria-hidden />
            {`Party · ${roomId}`}
          </span>
          <span className="text-xs text-graphite tabular">{syncStatusLabel}</span>
          {party.error ? <span className="text-xs text-destructive">{party.error}</span> : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!userState.signedIn ? (
            <button
              type="button"
              onClick={() => setNameModalOpen(true)}
              className="press flex h-8 items-center gap-2 rounded-md border border-rule bg-ink-0/60 px-2.5 text-xs text-paper hover:border-blueline"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={currentAvatar.url} alt="" className="size-5 rounded-full object-cover" />
              <span>{activeName}</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={copyInviteLink}
            className="press flex h-8 items-center gap-1.5 rounded-md bg-blueline px-3 text-xs font-medium text-[var(--on-blueline)]"
          >
            {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
            {copied ? 'Link Copied' : 'Invite Friends'}
          </button>
        </div>
      </div>

      {/* Scheduled Start Notice */}
      {waitingScheduleMs > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blueline/40 bg-blueline/10 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <CalendarClock className="size-5 text-blueline" aria-hidden />
            <div>
              <p className="text-sm font-medium text-paper">Scheduled group screening</p>
              <p className="text-xs text-graphite">
                Playback unlocks cleanly when the countdown reaches zero or when the host presses Start Now.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="font-display text-xl font-bold text-blueline tabular">
              {formatCountdown(waitingScheduleMs)}
            </span>
            {party.isHost ? (
              <button
                type="button"
                onClick={() => party.sendControl('play', { basePositionSec: 0 })}
                className="press flex h-9 items-center gap-1.5 rounded-md bg-blueline px-3 text-xs font-medium text-[var(--on-blueline)]"
              >
                <Play className="size-3.5" aria-hidden />
                Start Now
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Main Theater + Drawer Layout */}
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1">
          <div className="relative">
            {autoplayBlocked ? (
              <div className="mb-3 flex items-center justify-between gap-3 rounded-md border border-blueline/50 bg-blueline/15 px-4 py-2.5 text-sm text-paper">
                <span className="flex items-center gap-2">
                  <Volume2 className="size-4 text-blueline" aria-hidden />
                  Your browser paused synced autoplay until you tap Play.
                </span>
                <button
                  type="button"
                  onClick={handleDismissAutoplayPrompt}
                  className="press h-8 shrink-0 rounded-md bg-blueline px-3 text-xs font-medium text-[var(--on-blueline)]"
                >
                  Tap to Sync &amp; Play
                </button>
              </div>
            ) : null}

            <PlayerShell
              animeId={activeRoom.animeId}
              malId={activeRoom.malId}
              poster={activeRoom.poster}
              cover={activeRoom.poster}
              color={null}
              title={activeRoom.title}
              episode={activeRoom.episode}
              episodeTitle={null}
              totalEpisodes={activeRoom.totalEpisodes}
              durationMin={24}
              prevHref={null}
              nextHref={null}
              partyBridge={bridge}
            />

            {/* 1-Tap Watch Party Exposure Reactions */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rule bg-ink-1 px-3 py-2">
              <span className="font-condensed text-xs uppercase tracking-wider text-graphite">
                Quick stamp @ timeline
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_REACTIONS.map((item) => {
                  const active = quickSentTag === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={!party.connected}
                      onClick={() => {
                        party.sendExposureStamp(item.label, item.id, liveCurrentTime)
                        setQuickSentTag(item.id)
                        if (quickTimerRef.current) clearTimeout(quickTimerRef.current)
                        quickTimerRef.current = setTimeout(() => setQuickSentTag(null), 1100)
                      }}
                      className={cn(
                        'press flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors disabled:opacity-45',
                        active
                          ? 'border-blueline bg-blueline/20 text-paper'
                          : 'border-rule bg-ink-0/60 text-paper/85 hover:border-blueline/60 hover:text-paper'
                      )}
                      aria-label={`Pin ${item.label} Exposure Note at current timestamp`}
                    >
                      <span className="size-1.5 rounded-full bg-blueline" aria-hidden />
                      <span>{active ? 'Pinned' : item.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {!party.canControl ? (
              <p className="mt-2 flex items-center gap-1.5 text-xs text-graphite">
                <Users className="size-3.5" aria-hidden />
                Host controls playback. You can still pick your own server, quality, subtitles, and pin Exposure Notes.
              </p>
            ) : null}
          </div>
        </div>

        <aside className="w-full shrink-0 lg:w-[370px]">
          <PartyDrawer
            room={activeRoom}
            selfPeerId={party.selfPeerId}
            isHost={party.isHost}
            canControl={party.canControl}
            connected={party.connected}
            peers={party.peers}
            messages={party.messages}
            sceneMarks={party.sceneMarks}
            activePoll={party.activePoll}
            readyCheckId={party.readyCheckId}
            currentTimeSec={liveCurrentTime}
            exposureEnabled={exposureEnabled}
            onToggleExposure={() => setExposureEnabled((e) => !e)}
            onSendChat={party.sendChat}
            onSendStamp={party.sendExposureStamp}
            onReactStamp={party.reactToStamp}
            onSeekTo={(sec) => {
              if (!party.canControl) return
              party.sendControl('seek', { basePositionSec: sec })
            }}
            onStartReadyCheck={party.startReadyCheck}
            onAckReadyCheck={party.ackReadyCheck}
            onCreatePoll={party.createPoll}
            onVotePoll={party.votePoll}
            onClosePoll={party.closePoll}
            onUpdateSettings={party.updateSettings}
            onKickPeer={party.kickPeer}
            onTransferHost={party.transferHost}
          />
        </aside>
      </div>

      {/* Guest Profile Editor Modal */}
      {nameModalOpen ? (
        <div
          onClick={() => setNameModalOpen(false)}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-0/80 p-4"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Edit guest screening profile"
            onClick={(e) => e.stopPropagation()}
            className="acetate flex w-full max-w-md flex-col gap-4 rounded-xl border border-rule p-5"
          >
            <h2 className="font-display text-lg font-bold text-paper">Screening Profile</h2>
            <label className="flex flex-col gap-1.5 text-xs text-graphite">
              Display Name
              <input
                value={guestName}
                maxLength={24}
                onChange={(e) => {
                  setGuestName(e.target.value)
                  try {
                    window.localStorage.setItem('nyanime.party.guestName', e.target.value)
                  } catch {}
                }}
                className="h-10 rounded-md border border-rule bg-ink-0 px-3 text-sm text-paper"
              />
            </label>
            <div className="flex flex-col gap-1.5">
              <p className="text-xs text-graphite">Choose Anime Cel Avatar</p>
              <div className="grid grid-cols-6 gap-2">
                {AVATARS.slice(0, 12).map((av) => (
                  <button
                    key={av.id}
                    type="button"
                    onClick={() => {
                      setGuestAvatarId(av.id)
                      try {
                        window.localStorage.setItem('nyanime.party.guestAvatar', String(av.id))
                      } catch {}
                    }}
                    className={cn(
                      'overflow-hidden rounded-full border-2 p-0.5',
                      guestAvatarId === av.id ? 'border-blueline' : 'border-transparent opacity-70 hover:opacity-100'
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={av.url} alt={av.name} className="aspect-square w-full rounded-full object-cover" />
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setNameModalOpen(false)}
              className="press h-10 rounded-md bg-blueline text-sm font-medium text-[var(--on-blueline)]"
            >
              Save Profile
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
