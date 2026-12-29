'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useState } from 'react'
import {
  CalendarClock,
  Film,
  Globe,
  Lock,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Users,
} from 'lucide-react'
import { createPartyRoom, listPublicPartyRooms } from '@/lib/party/client'
import { fetchPool } from '@/lib/cloud-pool'
import type { DirectoryRoomSummary, PartyAudio, PartyControlMode } from '@/lib/party/protocol'
import { useUserState } from '@/lib/user-store'
import { cn } from '@/lib/utils'

interface SearchAnimeOption {
  id: number
  title: string
  cover: string | null
  meta: string
}

export function PartyLobby() {
  const router = useRouter()
  const userState = useUserState()

  const [rooms, setRooms] = useState<DirectoryRoomSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [roomCode, setRoomCode] = useState('')
  const [createOpen, setCreateOpen] = useState(false)

  // Create room form state
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SearchAnimeOption[]>([])
  const [searching, setSearching] = useState(false)
  const [selectedAnime, setSelectedAnime] = useState<SearchAnimeOption | null>(null)
  const [episode, setEpisode] = useState(1)
  const [audio, setAudio] = useState<PartyAudio>('sub')
  const [isPublic, setIsPublic] = useState(true)
  const [controlMode, setControlMode] = useState<PartyControlMode>('host')
  const [delayMinutes, setDelayMinutes] = useState(0)
  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const refreshRooms = useCallback(async () => {
    setLoading(true)
    try {
      const list = await listPublicPartyRooms()
      setRooms(list)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshRooms()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshRooms()
      }
    }, 20_000)
    return () => clearInterval(timer)
  }, [refreshRooms])

  useEffect(() => {
    const q = searchQuery.trim()
    if (q.length < 2) {
      setSearchResults([])
      return
    }
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      setSearching(true)
      try {
        const res = await fetchPool(`/api/search?q=${encodeURIComponent(q)}`, {
          kind: 'next-only',
          signal: ctrl.signal,
        })
        if (!res.ok) return
        const data = (await res.json()) as { anime?: SearchAnimeOption[] }
        setSearchResults(Array.isArray(data.anime) ? data.anime : [])
      } catch {
        // ignore abort
      } finally {
        setSearching(false)
      }
    }, 240)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
  }, [searchQuery])

  const handleJoinCode = (e: React.FormEvent) => {
    e.preventDefault()
    const raw = roomCode.trim()
    if (!raw) return
    const extracted = raw.includes('/party/') ? raw.split('/party/').pop()?.split(/[?#]/)[0] || raw : raw
    router.push(`/party/${encodeURIComponent(extracted.toLowerCase())}`)
  }

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedAnime || creating) {
      setFormError('Select an anime first.')
      return
    }
    setCreating(true)
    setFormError(null)
    try {
      const scheduledStartMs = delayMinutes > 0 ? Date.now() + delayMinutes * 60_000 : null
      const { room } = await createPartyRoom({
        animeId: selectedAnime.id,
        title: selectedAnime.title,
        poster: selectedAnime.cover,
        episode: Math.max(1, episode),
        audio,
        isPublic,
        controlMode,
        scheduledStartMs,
        hostName: userState.signedIn ? userState.user.name : 'Animator Host',
      })
      router.push(`/party/${room.roomId}`)
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to start screening room.')
      setCreating(false)
    }
  }

  return (
    <div className="mx-auto flex max-w-[1536px] flex-col gap-10 px-4 pb-16 pt-24 md:px-8 lg:pt-28">
      {/* Header */}
      <header className="flex flex-col justify-between gap-6 border-b border-rule pb-8 md:flex-row md:items-end">
        <div className="flex max-w-2xl flex-col gap-2">
          <p className="inline-flex w-fit items-center gap-1.5 font-condensed text-sm uppercase tracking-wider text-blueline">
            <Sparkles className="size-4" aria-hidden />
            Light Table Screening Rooms
          </p>
          <h1 className="font-expanded text-3xl font-extrabold text-balance md:text-5xl">
            Watch Together
          </h1>
          <p className="text-sm leading-relaxed text-graphite md:text-base">
            Sync playback frame-for-frame with friends, keep your own fastest stream server and dual subtitles,
            run Animator Ready Checks, and pin timestamped Exposure Notes onto scenes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <form onSubmit={handleJoinCode} className="flex items-center gap-2">
            <input
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value)}
              placeholder="Room code (e.g. a7k2-9m3p)"
              aria-label="Room code or invite link"
              className="h-11 w-56 rounded-md border border-rule bg-ink-1 px-3 text-sm text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
            />
            <button
              type="submit"
              disabled={!roomCode.trim()}
              className="press h-11 rounded-md border border-rule bg-ink-1 px-4 text-sm font-medium text-paper hover:border-blueline disabled:opacity-40"
            >
              Join
            </button>
          </form>

          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="press flex h-11 items-center gap-2 rounded-md bg-blueline px-5 text-sm font-medium text-[var(--on-blueline)]"
          >
            <Plus className="size-4" aria-hidden />
            Host Screening
          </button>
        </div>
      </header>

      {/* Public Live Rooms */}
      <section aria-labelledby="live-rooms-heading" className="flex flex-col gap-5">
        <div className="flex items-center justify-between">
          <h2 id="live-rooms-heading" className="font-display text-xl font-bold text-paper">
            Public Screenings
          </h2>
          <button
            type="button"
            onClick={() => void refreshRooms()}
            className="press flex h-9 items-center gap-1.5 rounded-md border border-rule px-3 text-xs text-graphite hover:text-paper"
          >
            <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} aria-hidden />
            Refresh
          </button>
        </div>

        {loading && rooms.length === 0 ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="skeleton h-40 rounded-lg" />
            ))}
          </div>
        ) : rooms.length === 0 ? (
          <div className="flex flex-col items-center gap-4 rounded-xl border border-rule bg-ink-1 p-10 text-center">
            <Radio className="size-8 text-graphite" aria-hidden />
            <div className="space-y-1">
              <p className="font-display text-lg font-semibold text-paper">No public screening rooms live</p>
              <p className="text-sm text-graphite">
                Start a public room for the community or launch a private invite-only screening from any episode page.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="press flex h-10 items-center gap-1.5 rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)]"
            >
              <Plus className="size-4" aria-hidden />
              Start First Room
            </button>
          </div>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rooms.map((r) => (
              <Link
                key={r.roomId}
                href={`/party/${r.roomId}`}
                prefetch={false}
                className="press group flex gap-4 rounded-xl border border-rule bg-ink-1 p-3.5 transition-colors hover:border-blueline/60"
              >
                <div className="relative aspect-[2/3] w-20 shrink-0 overflow-hidden rounded-md bg-ink-0">
                  {r.poster ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={r.poster} alt="" className="size-full object-cover" />
                  ) : (
                    <div className="flex size-full items-center justify-center">
                      <Film className="size-5 text-graphite" aria-hidden />
                    </div>
                  )}
                </div>
                <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <span
                        className={cn(
                          'size-2 rounded-full',
                          r.isPlaying ? 'bg-blueline peg-live' : 'bg-graphite'
                        )}
                      />
                      <span className="font-condensed text-xs uppercase tracking-wider text-blueline">
                        {`EP ${r.episode} · ${r.audio.toUpperCase()}`}
                      </span>
                    </div>
                    <h3 className="mt-1 line-clamp-2 font-display text-base font-bold text-paper group-hover:text-blueline">
                      {r.title}
                    </h3>
                  </div>

                  <div className="flex items-center justify-between text-xs text-graphite tabular">
                    <span>{`Host: ${r.hostName}`}</span>
                    <span className="inline-flex items-center gap-1 text-paper">
                      <Users className="size-3.5 text-blueline" aria-hidden />
                      {r.viewerCount}
                    </span>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Host Screening Modal */}
      {createOpen ? (
        <div
          onClick={() => setCreateOpen(false)}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-0/80 p-4"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Host a Watch Together screening"
            onClick={(e) => e.stopPropagation()}
            className="acetate flex max-h-[90dvh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-xl border border-rule p-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-paper">Host Screening Room</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="text-sm text-graphite hover:text-paper"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleCreateRoom} className="flex flex-col gap-4">
              {/* Anime Search Picker */}
              <div className="flex flex-col gap-2">
                <label className="text-xs font-medium text-graphite">
                  1. Pick an anime
                  <div className="relative mt-1.5">
                    <Search className="absolute left-3 top-3 size-4 text-graphite" aria-hidden />
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search anime (e.g. One Piece, Frieren...)"
                      className="h-10 w-full rounded-md border border-rule bg-ink-0 pl-9 pr-3 text-sm text-paper focus:border-blueline focus:outline-none"
                    />
                  </div>
                </label>

                {selectedAnime ? (
                  <div className="flex items-center justify-between gap-3 rounded-md border border-blueline/60 bg-blueline/10 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-paper">{selectedAnime.title}</p>
                      <p className="text-xs text-graphite">{selectedAnime.meta}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedAnime(null)}
                      className="text-xs text-blueline hover:underline"
                    >
                      Change
                    </button>
                  </div>
                ) : searchResults.length > 0 ? (
                  <ul className="max-h-44 space-y-1 overflow-y-auto rounded-md border border-rule bg-ink-0 p-1.5">
                    {searchResults.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedAnime(item)
                            setSearchResults([])
                          }}
                          className="flex w-full items-center gap-2.5 rounded p-1.5 text-left hover:bg-ink-1"
                        >
                          {item.cover ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={item.cover} alt="" className="h-10 w-7 shrink-0 rounded object-cover" />
                          ) : null}
                          <div className="min-w-0">
                            <p className="truncate text-sm text-paper">{item.title}</p>
                            <p className="truncate text-xs text-graphite">{item.meta}</p>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : searching ? (
                  <p className="text-xs text-graphite">Searching...</p>
                ) : null}
              </div>

              {/* Episode & Audio */}
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 text-xs text-graphite">
                  Episode
                  <input
                    type="number"
                    min={1}
                    max={5000}
                    value={episode}
                    onChange={(e) => setEpisode(Math.max(1, Number(e.target.value) || 1))}
                    className="h-10 rounded-md border border-rule bg-ink-0 px-3 text-sm text-paper tabular"
                  />
                </label>

                <div className="flex flex-col gap-1 text-xs text-graphite">
                  Audio Track
                  <div className="grid h-10 grid-cols-2 rounded-md border border-rule bg-ink-0 p-1">
                    {(['sub', 'dub'] as const).map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => setAudio(a)}
                        className={cn(
                          'rounded text-xs font-medium uppercase',
                          audio === a ? 'bg-blueline text-[var(--on-blueline)]' : 'text-graphite'
                        )}
                      >
                        {a}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Privacy & Controls */}
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setIsPublic((v) => !v)}
                  className={cn(
                    'flex h-10 items-center justify-center gap-1.5 rounded-md border px-3 text-xs',
                    isPublic ? 'border-blueline bg-blueline/10 text-paper' : 'border-rule bg-ink-0 text-graphite'
                  )}
                >
                  {isPublic ? <Globe className="size-3.5 text-blueline" /> : <Lock className="size-3.5" />}
                  {isPublic ? 'Public Room' : 'Private Invite'}
                </button>
                <button
                  type="button"
                  onClick={() => setControlMode((m) => (m === 'host' ? 'open' : 'host'))}
                  className={cn(
                    'flex h-10 items-center justify-center gap-1.5 rounded-md border px-3 text-xs',
                    controlMode === 'open' ? 'border-blueline bg-blueline/10 text-paper' : 'border-rule bg-ink-0 text-paper'
                  )}
                >
                  {controlMode === 'open' ? <Users className="size-3.5 text-blueline" /> : <Lock className="size-3.5" />}
                  {controlMode === 'open' ? 'Open Controls' : 'Host Only'}
                </button>
              </div>

              {/* Schedule */}
              <label className="flex flex-col gap-1 text-xs text-graphite">
                <span className="flex items-center gap-1.5">
                  <CalendarClock className="size-3.5" aria-hidden />
                  Start Delay (optional)
                </span>
                <select
                  value={delayMinutes}
                  onChange={(e) => setDelayMinutes(Number(e.target.value) || 0)}
                  className="h-10 rounded-md border border-rule bg-ink-0 px-3 text-sm text-paper"
                >
                  <option value={0}>Instant start</option>
                  <option value={2}>Start in 2 minutes</option>
                  <option value={5}>Start in 5 minutes</option>
                  <option value={10}>Start in 10 minutes</option>
                </select>
              </label>

              {formError ? <p className="text-xs text-destructive">{formError}</p> : null}

              <button
                type="submit"
                disabled={creating || !selectedAnime}
                className="press h-11 rounded-md bg-blueline font-medium text-[var(--on-blueline)] disabled:opacity-40"
              >
                {creating ? 'Creating Screening Room...' : 'Launch Screening Room'}
              </button>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  )
}
