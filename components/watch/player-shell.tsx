'use client'

import type HlsType from 'hls.js'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  AlertTriangle,
  Camera,
  Captions,
  Check,
  ChevronLeft,
  ChevronRight,
  FastForward,
  Gauge,
  Lightbulb,
  Maximize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Sliders,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { Crosshairs } from '@/components/cel/motifs'
import { ExposureNotesOverlay } from '@/components/party/exposure-notes-overlay'
import { createPartyRoom } from '@/lib/party/client'
import { CLOUD_ORIGINS, fetchPool, getStreamProxyOrigins, markOriginUnhealthy } from '@/lib/cloud-pool'
import type { PartyPlayerBridge } from '@/lib/party/bridge'
import {
  fetchPlaybackSources,
  prefetchPlaybackSources,
  reportStreamHostFailed,
  reportWorkingProvider,
  toProxiedStreamUrl,
  type ClientStreamSource,
} from '@/lib/streaming/client'
import { getUserSnapshot, useUserState, userActions } from '@/lib/user-store'
import { cn } from '@/lib/utils'

const SPEEDS = [0.5, 1, 1.25, 1.5, 2] as const

const SHORTCUTS: [string, string][] = [
  ['Space / K', 'Play or pause'],
  ['J / L', 'Back or forward 10s'],
  ['Left / Right', 'Seek 5s'],
  ['0 - 9', 'Jump 0% to 90%'],
  ['F', 'Fullscreen'],
  ['M', 'Mute'],
  ['C', 'Snap cel frame'],
  ['N', 'Next episode'],
  ['Shift + ?', 'This sheet'],
]

type StageStatus = 'connecting' | 'buffering' | 'ready' | 'failed'

function formatClock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`
}

function stripVttMarkup(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim()
}

function pickDefaultEnglishLabel(labels: string[]): string | null {
  const exact = labels.find((l) => l.toLowerCase() === 'english')
  if (exact) return exact
  const partial = labels.find((l) => /\benglish\b|^en\b/i.test(l))
  return partial ?? labels[0] ?? null
}

export function PlayerShell({
  animeId,
  malId,
  poster,
  cover,
  color,
  title,
  titleEn,
  titleRo,
  totalEpisodes,
  isMovie,
  episode,
  episodeTitle,
  episodeBrief,
  durationMin,
  prevHref,
  nextHref,
  partyBridge,
}: {
  animeId: number
  malId?: number | null
  poster: string | null
  cover: string | null
  color: string | null
  title: string
  titleEn?: string | null
  titleRo?: string | null
  totalEpisodes?: number | null
  isMovie?: boolean
  episode: number
  episodeTitle: string | null
  episodeBrief?: string | null
  durationMin: number | null
  prevHref: string | null
  nextHref: string | null
  partyBridge?: PartyPlayerBridge
}) {
  const router = useRouter()
  const userState = useUserState()
  const fallbackTotal = (durationMin ?? 24) * 60

  const frameRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hlsRef = useRef<HlsType | null>(null)
  const hlsActiveRef = useRef(false)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const bufferingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const resumeTimeRef = useRef(0)
  const restoredProgressRef = useRef(false)

  const [sources, setSources] = useState<ClientStreamSource[]>([])
  const [sourceIndex, setSourceIndex] = useState(0)
  const [proxyAttempt, setProxyAttempt] = useState(0)
  const [resolveAttempt, setResolveAttempt] = useState(0)

  const [playing, setPlaying] = useState(false)
  const [durationSec, setDurationSec] = useState(fallbackTotal)
  const [currentTime, setCurrentTime] = useState(0)
  const [volume, setVolume] = useState(0.85)
  const [muted, setMuted] = useState(false)
  const [brightness, setBrightness] = useState(1)
  const [speed, setSpeed] = useState<number>(1)
  const [boost2x, setBoost2x] = useState(false)

  const [qualityOptions, setQualityOptions] = useState<Array<{ label: string; level: number }>>([
    { label: 'Auto', level: -1 },
  ])
  const [selectedLevel, setSelectedLevel] = useState<number>(-1)
  const [subtitle, setSubtitle] = useState<string>(() => (userState.playback.audio === 'dub' ? 'Off' : 'English'))
  const [secondarySubtitle, setSecondarySubtitle] = useState<string>('Off')
  const [dualCues, setDualCues] = useState<{ primary: string[]; secondary: string[] }>({
    primary: [],
    secondary: [],
  })
  const userSubChoiceRef = useRef<boolean>(false)
  const [stage, setStage] = useState<{ status: StageStatus; label: string }>({
    status: 'connecting',
    label: 'Resolving stream sources...',
  })

  const [idle, setIdle] = useState(false)
  const [openMenu, setOpenMenu] = useState<'cc' | 'quality' | 'speed' | null>(null)
  const [help, setHelp] = useState(false)
  const [reportOpen, setReportOpen] = useState(false)
  const [reportNote, setReportNote] = useState('')
  const [reportSent, setReportSent] = useState(false)
  const [creatingParty, setCreatingParty] = useState(false)
  const [lightsOff, setLightsOff] = useState(false)
  const [ripple, setRipple] = useState<{ side: 'left' | 'right'; key: number } | null>(null)
  const [gestureHud, setGestureHud] = useState<string | null>(null)
  const [nextCountdown, setNextCountdown] = useState<number | null>(null)
  const [nextCancelled, setNextCancelled] = useState(false)
  const [shutterFlash, setShutterFlash] = useState(false)
  const [aniSkip, setAniSkip] = useState<{
    intro: { start: number; end: number } | null
    outro: { start: number; end: number } | null
  }>({ intro: null, outro: null })
  const aniSkipQueriedLenRef = useRef<number>(0)
  const snapTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const lastTap = useRef<{ time: number; side: 'left' | 'right' }>({ time: 0, side: 'left' })
  const holdTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const touchStart = useRef<{ x: number; y: number; vol: number; bri: number; active: boolean } | null>(null)
  const completedSent = useRef(false)
  const lastSavedTickRef = useRef(0)
  const lastCloudSyncRef = useRef(0)
  const latestTimeRef = useRef({ currentTime: 0, duration: fallbackTotal })

  const audio = userState.playback.audio
  const dub = audio === 'dub'
  const autoNext = userState.playback.autoNext
  const skipIntroEnabled = userState.playback.skipIntro

  const currentSource = sources[sourceIndex] ?? null
  const isEmbed = currentSource?.type === 'embed'
  const isTorrent = currentSource?.type === 'torrent'
  const total = durationSec > 0 ? durationSec : fallbackTotal

  const providerIntro =
    currentSource?.intro &&
    Number.isFinite(currentSource.intro.end) &&
    currentSource.intro.end > (currentSource.intro.start ?? 0) + 5
      ? { start: Math.max(0, currentSource.intro.start), end: Math.min(total > 10 ? total - 5 : currentSource.intro.end, currentSource.intro.end) }
      : null
  const activeIntro = providerIntro ?? aniSkip.intro
  const hasIntro = Boolean(activeIntro && activeIntro.end > activeIntro.start + 5)
  const introStart = hasIntro ? activeIntro!.start : 0
  const introEnd = hasIntro ? activeIntro!.end : 0

  const providerOutro =
    currentSource?.outro &&
    Number.isFinite(currentSource.outro.end) &&
    currentSource.outro.end > (currentSource.outro.start ?? 0) + 5
      ? {
          start: Math.max(introEnd, currentSource.outro.start),
          end: Math.min(total > 5 ? total - 2 : currentSource.outro.end, currentSource.outro.end),
        }
      : null
  const activeOutro = providerOutro ?? aniSkip.outro
  const hasOutro = Boolean(activeOutro && activeOutro.end > activeOutro.start + 5)
  const outroStart = hasOutro ? activeOutro!.start : 0
  const outroEnd = hasOutro ? activeOutro!.end : 0

  // Fetch accurate crowd-sourced skip timings (AniSkip) per anime & episode
  useEffect(() => {
    const controller = new AbortController()
    setAniSkip({ intro: null, outro: null })
    const initialLen = durationMin && durationMin > 0 ? Math.round(durationMin * 60) : 0
    aniSkipQueriedLenRef.current = initialLen

    const qs = new URLSearchParams({
      episode: String(episode),
    })
    if (malId) qs.set('malId', String(malId))
    if (initialLen > 0) qs.set('episodeLength', String(initialLen))

    fetchPool(`/api/anime/${animeId}/skip-times?${qs.toString()}`, {
      kind: 'next-only',
      signal: controller.signal,
    })
      .then((r) =>
        r.ok
          ? (r.json() as Promise<{ intro?: { start: number; end: number } | null; outro?: { start: number; end: number } | null }>)
          : null
      )
      .then((data) => {
        if (!data || controller.signal.aborted) return
        setAniSkip({
          intro: data.intro ?? null,
          outro: data.outro ?? null,
        })
      })
      .catch(() => {})

    return () => controller.abort()
  }, [animeId, malId, episode, durationMin])

  // Re-query AniSkip with exact video duration if loadedMetadata duration differs significantly
  useEffect(() => {
    if (!Number.isFinite(durationSec) || durationSec < 60) return
    const rounded = Math.round(durationSec)
    if (Math.abs(rounded - aniSkipQueriedLenRef.current) < 15) return
    aniSkipQueriedLenRef.current = rounded
    const controller = new AbortController()
    const qs = new URLSearchParams({
      episode: String(episode),
      episodeLength: String(rounded),
    })
    if (malId) qs.set('malId', String(malId))

    fetchPool(`/api/anime/${animeId}/skip-times?${qs.toString()}`, {
      kind: 'next-only',
      signal: controller.signal,
    })
      .then((r) =>
        r.ok
          ? (r.json() as Promise<{ intro?: { start: number; end: number } | null; outro?: { start: number; end: number } | null }>)
          : null
      )
      .then((data) => {
        if (!data || controller.signal.aborted) return
        if (data.intro || data.outro) {
          setAniSkip((prev) => ({
            intro: data.intro ?? prev.intro,
            outro: data.outro ?? prev.outro,
          }))
        }
      })
      .catch(() => {})

    return () => controller.abort()
  }, [animeId, malId, episode, durationSec])

  // Reset restoration flags only when anime or episode switches (never on saveWatchProgress ticks)
  useEffect(() => {
    const entry = getUserSnapshot().progress[animeId]
    const savedAt = entry && entry.episode === episode ? entry.currentTime : 0
    resumeTimeRef.current = savedAt
    restoredProgressRef.current = false
    completedSent.current = false
    lastSavedTickRef.current = savedAt
    lastCloudSyncRef.current = 0
    latestTimeRef.current = { currentTime: savedAt, duration: fallbackTotal }
    setCurrentTime(savedAt)
    setDurationSec(fallbackTotal)
    setNextCancelled(false)
    setNextCountdown(null)
    setPlaying(false)
  }, [animeId, episode, fallbackTotal])

  // Flush unsynced watch progress to Firestore when leaving the page or hiding the tab
  useEffect(() => {
    const flush = () => {
      if (completedSent.current) return
      const { currentTime: ct, duration: dur } = latestTimeRef.current
      if (ct <= 2) return
      if (Date.now() - lastCloudSyncRef.current < 3000) return
      lastCloudSyncRef.current = Date.now()
      userActions.saveWatchProgress(
        {
          animeId,
          episode,
          title,
          episodeTitle,
          thumbnail: poster,
          cover,
          banner: poster,
          color,
          currentTime: ct,
          duration: dur > 0 ? dur : fallbackTotal,
          totalEpisodes: totalEpisodes ?? null,
          category: audio,
          malId: malId ?? null,
        },
        false,
      )
    }
    const onHidden = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', flush)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', flush)
      flush()
    }
  }, [animeId, episode, title, episodeTitle, poster, cover, color, fallbackTotal, totalEpisodes, audio, malId])

  // Apply Sub (English primary) / Dub (Off) subtitle defaults on episode or audio toggle
  useEffect(() => {
    userSubChoiceRef.current = false
    setSubtitle(audio === 'dub' ? 'Off' : 'English')
    setSecondarySubtitle('Off')
    setDualCues({ primary: [], secondary: [] })
  }, [animeId, episode, audio])

  // Orchestrate playback sources with AbortController on rapid episode/audio switching
  useEffect(() => {
    const controller = new AbortController()
    let active = true

    setSources([])
    setSourceIndex(0)
    setStage({ status: 'connecting', label: 'Resolving stream sources...' })
    setQualityOptions([{ label: 'Auto', level: -1 }])
    setSelectedLevel(-1)

    fetchPlaybackSources({
      anilistId: animeId,
      malId,
      titleEn: titleEn || title,
      titleRo: titleRo || title,
      episode,
      totalEpisodes,
      audio,
      isMovie,
      signal: controller.signal,
    })
      .then(async (resolved) => {
        if (!active || controller.signal.aborted) return
        if (resolved.length === 0 && audio === 'dub') {
          const subFallback = await fetchPlaybackSources({
            anilistId: animeId,
            malId,
            titleEn: titleEn || title,
            titleRo: titleRo || title,
            episode,
            totalEpisodes,
            audio: 'sub',
            isMovie,
            signal: controller.signal,
          })
          if (!active || controller.signal.aborted) return
          if (subFallback.length > 0) {
            setSources(subFallback)
            setSourceIndex(0)
            setGestureHud('Dub unavailable — playing Sub')
            setTimeout(() => setGestureHud(null), 2500)
            return
          }
        }
        if (resolved.length === 0) {
          setStage({ status: 'failed', label: 'No playable sources found for this episode.' })
          return
        }
        setSources(resolved)
        setSourceIndex(0)
      })
      .catch((err) => {
        if (!active || controller.signal.aborted) return
        if (err instanceof DOMException && err.name === 'AbortError') return
        setStage({ status: 'failed', label: 'Unable to reach streaming providers.' })
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [animeId, malId, title, titleEn, titleRo, episode, totalEpisodes, audio, isMovie, resolveAttempt])

  const switchSourceIndex = useCallback((nextIdx: number) => {
    const liveTime = videoRef.current?.currentTime
    if (typeof liveTime === 'number' && Number.isFinite(liveTime) && liveTime > 2) {
      resumeTimeRef.current = liveTime
      restoredProgressRef.current = false
    }
    hlsActiveRef.current = false
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
    if (bufferingTimerRef.current) {
      clearTimeout(bufferingTimerRef.current)
      bufferingTimerRef.current = null
    }
    if (hlsRef.current) {
      try {
        hlsRef.current.destroy()
      } catch {
        // Ignore teardown errors on rapid switching
      }
      hlsRef.current = null
    }
    setProxyAttempt(0)
    setSourceIndex(nextIdx)
  }, [])

  const rawStreamUrl = currentSource?.directUrl || currentSource?.url || ''
  const proxyPool = useMemo(() => {
    void sourceIndex
    return getStreamProxyOrigins()
  }, [sourceIndex])

  const activeProxyOrigin = proxyPool[proxyAttempt] ?? proxyPool[0] ?? ''

  const proxiedSourceUrl = useMemo(() => {
    if (!currentSource || isEmbed) return ''
    return toProxiedStreamUrl(rawStreamUrl, currentSource.headers, false, activeProxyOrigin)
  }, [currentSource, isEmbed, rawStreamUrl, activeProxyOrigin])

  const failoverToNextSource = useCallback(() => {
    if (proxiedSourceUrl) {
      try {
        const failedOrigin = new URL(proxiedSourceUrl, window.location.origin).origin
        if (failedOrigin && failedOrigin !== window.location.origin) {
          markOriginUnhealthy(failedOrigin)
        }
      } catch {
        // Ignore URL parsing errors
      }
    }
    // Try remaining proxy origins (Render / Vercel / CF Edge) for the same stream before switching server
    if (!isEmbed && proxyAttempt + 1 < proxyPool.length) {
      const liveTime = videoRef.current?.currentTime
      if (typeof liveTime === 'number' && Number.isFinite(liveTime) && liveTime > 2) {
        resumeTimeRef.current = liveTime
        restoredProgressRef.current = false
      }
      setProxyAttempt((prev) => prev + 1)
      return
    }
    if (sourceIndex + 1 < sources.length) {
      switchSourceIndex(sourceIndex + 1)
    } else {
      setStage({ status: 'failed', label: 'All servers exhausted. Retry or switch Sub/Dub.' })
    }
  }, [proxiedSourceUrl, isEmbed, proxyAttempt, proxyPool.length, sourceIndex, sources.length, switchSourceIndex])

  const availableTracks = useMemo(() => {
    if (!currentSource || isEmbed) return []
    const subtitleOrigin =
      activeProxyOrigin === CLOUD_ORIGINS.render ? CLOUD_ORIGINS.cfStreamEdge : activeProxyOrigin
    const labelCounts = new Map<string, number>()
    const seenUrls = new Set<string>()
    const unique: Array<{ lang: string; src: string }> = []
    for (const t of currentSource.tracks) {
      const proxied = toProxiedStreamUrl(t.url, currentSource.headers, false, subtitleOrigin)
      if (!proxied || seenUrls.has(proxied)) continue
      seenUrls.add(proxied)
      const baseLang = (t.lang || 'English').trim() || 'English'
      const count = (labelCounts.get(baseLang) || 0) + 1
      labelCounts.set(baseLang, count)
      const label = count === 1 ? baseLang : `${baseLang} · ${count}`
      unique.push({ lang: label, src: proxied })
    }
    return unique
  }, [currentSource, isEmbed, activeProxyOrigin])

  const subtitleOptions = useMemo(() => {
    return ['Off', ...availableTracks.map((t) => t.lang)]
  }, [availableTracks])

  useEffect(() => {
    const trackLabels = availableTracks.map((t) => t.lang)
    if (trackLabels.length === 0) return

    if (audio === 'sub' && !userSubChoiceRef.current) {
      const preferred = pickDefaultEnglishLabel(trackLabels)
      if (preferred && subtitle !== preferred) setSubtitle(preferred)
    } else if (subtitle !== 'Off' && !trackLabels.includes(subtitle)) {
      const fallback = audio === 'dub' ? 'Off' : pickDefaultEnglishLabel(trackLabels) || 'Off'
      setSubtitle(fallback)
    }

    if (secondarySubtitle !== 'Off' && (!trackLabels.includes(secondarySubtitle) || secondarySubtitle === subtitle)) {
      setSecondarySubtitle('Off')
    }
  }, [audio, availableTracks, subtitle, secondarySubtitle])

  // Initialize HLS.js or native <video> source
  useEffect(() => {
    const video = videoRef.current
    if (!currentSource || isEmbed || !video || !proxiedSourceUrl) {
      if (isEmbed) {
        setStage({ status: 'ready', label: 'Ready' })
      }
      return
    }

    hlsActiveRef.current = false
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
    if (hlsRef.current) {
      hlsRef.current.destroy()
      hlsRef.current = null
    }

    setStage({
      status: 'buffering',
      label: isTorrent ? 'Connecting to torrent peers...' : `Connecting to ${currentSource.label}...`,
    })
    setQualityOptions([{ label: 'Auto', level: -1 }])
    setSelectedLevel(-1)

    const isHlsSource =
      !isTorrent && (currentSource.isM3U8 || currentSource.type === 'hls' || rawStreamUrl.includes('.m3u8'))

    if (!isHlsSource) {
      video.src = proxiedSourceUrl
      video.load()
      return () => {
        video.removeAttribute('src')
        video.load()
      }
    }

    let cancelled = false

    const initHls = async () => {
      const { default: Hls } = await import('hls.js')
      if (cancelled) return

      if (Hls.isSupported()) {
        const hls = new Hls({
          maxBufferLength: 24,
          maxMaxBufferLength: 60,
          maxBufferSize: 80 * 1000 * 1000,
          backBufferLength: 20,
          maxBufferHole: 1.5,
          nudgeOffset: 0.25,
          nudgeMaxRetry: 10,
          enableWorker: true,
          lowLatencyMode: false,
          startFragPrefetch: false,
          startLevel: -1,
          abrBandWidthFactor: 0.7,
          abrBandWidthUpFactor: 0.55,
          abrEwmaDefaultEstimate: 1_100_000,
          fragLoadingTimeOut: 12000,
          fragLoadingMaxRetry: 3,
          fragLoadingRetryDelay: 400,
          fragLoadingMaxRetryTimeout: 6000,
          manifestLoadingTimeOut: 10000,
          manifestLoadingMaxRetry: 2,
          manifestLoadingRetryDelay: 400,
          levelLoadingTimeOut: 10000,
          levelLoadingMaxRetry: 2,
          levelLoadingRetryDelay: 400,
        })

        hls.subtitleDisplay = false
        hls.subtitleTrack = -1
        hlsRef.current = hls
        hlsActiveRef.current = true
        hls.loadSource(proxiedSourceUrl)
        hls.attachMedia(video)

        let fatalRecoveryAttempts = 0
        let fragParsingFatals = 0
        let consecutiveFragErrors = 0
        let stallRecoveryCount = 0

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          reportWorkingProvider(currentSource.provider)
          if (nextHref) {
            prefetchPlaybackSources({
              anilistId: animeId,
              malId,
              titleEn: titleEn || title,
              titleRo: titleRo || title,
              episode: episode + 1,
              totalEpisodes,
              audio,
              isMovie,
            })
          }
          const levels = hls.levels
            .map((lvl, idx) => ({
              label: lvl.height ? `${lvl.height}p` : `Level ${idx + 1}`,
              level: idx,
            }))
            .reverse()
          setQualityOptions([{ label: 'Auto', level: -1 }, ...levels])
          setStage({ status: 'ready', label: 'Ready' })
          if (!restoredProgressRef.current && resumeTimeRef.current > 2) {
            restoredProgressRef.current = true
            video.currentTime = resumeTimeRef.current
          }
          video.play().catch(() => {})
        })

        hls.on(Hls.Events.FRAG_BUFFERED, () => {
          consecutiveFragErrors = 0
          stallRecoveryCount = 0
          if (bufferingTimerRef.current) {
            clearTimeout(bufferingTimerRef.current)
            bufferingTimerRef.current = null
          }
        })

        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (data.details === 'bufferSeekOverHole') return

          if (!data.fatal) {
            if (data.details === 'fragLoadError' || data.details === 'fragLoadTimeOut') {
              const statusCode = data.response?.code
              const isQuotaOrOriginDown =
                statusCode === 403 || statusCode === 429 || (typeof statusCode === 'number' && statusCode >= 500)
              if (isQuotaOrOriginDown) {
                reportStreamHostFailed(rawStreamUrl, statusCode)
              }
              consecutiveFragErrors += isQuotaOrOriginDown ? 3 : 1
              if (consecutiveFragErrors >= 5) {
                hls.destroy()
                hlsRef.current = null
                hlsActiveRef.current = false
                failoverToNextSource()
                return
              }
            } else if (data.details === 'bufferStalledError') {
              stallRecoveryCount += 1
              if (stallRecoveryCount >= 2 && hls.currentLevel > 0) {
                hls.nextLevel = hls.currentLevel - 1
              }
              if (stallRecoveryCount >= 2 && video.buffered.length > 0) {
                const ct = video.currentTime
                for (let i = 0; i < video.buffered.length; i++) {
                  const start = video.buffered.start(i)
                  const end = video.buffered.end(i)
                  if (start > ct && start - ct < 2.5 && end > start) {
                    video.currentTime = start + 0.05
                    break
                  }
                }
                hls.startLoad()
              }
              if (stallRecoveryCount >= 5) {
                hls.destroy()
                hlsRef.current = null
                hlsActiveRef.current = false
                failoverToNextSource()
                return
              }
            }
            return
          }

          fatalRecoveryAttempts += 1
          if (data.details === 'fragParsingError') fragParsingFatals += 1

          if (data.details === 'manifestLoadError') {
            const statusCode = data.response?.code
            const fastFailover =
              statusCode === 403 || statusCode === 429 || (typeof statusCode === 'number' && statusCode >= 500)
            if (fastFailover) {
              reportStreamHostFailed(rawStreamUrl, statusCode)
            }
            if (!fastFailover && fatalRecoveryAttempts <= 1) {
              retryTimerRef.current = setTimeout(() => {
                retryTimerRef.current = null
                if (hlsActiveRef.current && hlsRef.current) {
                  hlsRef.current.startLoad()
                }
              }, 1500)
              return
            }

            hls.destroy()
            hlsRef.current = null
            hlsActiveRef.current = false
            failoverToNextSource()
            return
          }

          if (fatalRecoveryAttempts > 2 || (data.details === 'fragParsingError' && fragParsingFatals > 0)) {
            hls.destroy()
            hlsRef.current = null
            hlsActiveRef.current = false
            failoverToNextSource()
            return
          }

          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            hls.startLoad()
          } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError()
          } else {
            hls.destroy()
            hlsRef.current = null
            hlsActiveRef.current = false
            failoverToNextSource()
          }
        })
        return
      }

      if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = proxiedSourceUrl
        hlsActiveRef.current = true
        video.load()
        return
      }

      failoverToNextSource()
    }

    void initHls()

    return () => {
      cancelled = true
      hlsActiveRef.current = false
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
      }
      if (bufferingTimerRef.current) {
        clearTimeout(bufferingTimerRef.current)
        bufferingTimerRef.current = null
      }
      if (hlsRef.current) {
        hlsRef.current.destroy()
        hlsRef.current = null
      }
      video.removeAttribute('src')
    }
  }, [currentSource, isEmbed, isTorrent, proxiedSourceUrl, rawStreamUrl, failoverToNextSource])

  // Sync audio, playback rate, and textTrack modes to the <video> element
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.volume = volume
    video.muted = muted
    video.playbackRate = boost2x ? 2 : speed
  }, [volume, muted, speed, boost2x, currentSource?.id])

  const hasSecondarySub =
    secondarySubtitle !== 'Off' && subtitle !== 'Off' && secondarySubtitle !== subtitle

  const readTrackCues = useCallback((track: TextTrack | null): string[] => {
    if (!track?.activeCues) return []
    const out: string[] = []
    for (let i = 0; i < track.activeCues.length; i++) {
      const cue = track.activeCues[i] as VTTCue | undefined
      const cleaned = stripVttMarkup(cue?.text || '')
      if (cleaned && !out.includes(cleaned)) out.push(cleaned)
    }
    return out
  }, [])

  const syncTextTracks = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    const tracks = video.textTracks
    let primaryTrack: TextTrack | null = null
    let secondaryTrack: TextTrack | null = null

    for (let i = 0; i < tracks.length; i++) {
      const tr = tracks[i]
      if (
        !primaryTrack &&
        subtitle !== 'Off' &&
        (tr.label === subtitle || tr.language === subtitle)
      ) {
        primaryTrack = tr
        tr.mode = hasSecondarySub ? 'hidden' : 'showing'
      } else if (
        hasSecondarySub &&
        !secondaryTrack &&
        (tr.label === secondarySubtitle || tr.language === secondarySubtitle)
      ) {
        secondaryTrack = tr
        tr.mode = 'hidden'
      } else {
        tr.mode = 'disabled'
      }
    }

    if (hasSecondarySub) {
      setDualCues({
        primary: readTrackCues(primaryTrack),
        secondary: readTrackCues(secondaryTrack),
      })
    } else {
      setDualCues({ primary: [], secondary: [] })
    }
  }, [subtitle, secondarySubtitle, hasSecondarySub, readTrackCues])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    syncTextTracks()
    const tracks = video.textTracks
    const boundTracks: TextTrack[] = []

    const bindCueListeners = () => {
      while (boundTracks.length) {
        const old = boundTracks.pop()
        old?.removeEventListener('cuechange', syncTextTracks)
      }
      if (!hasSecondarySub) return
      for (let i = 0; i < tracks.length; i++) {
        const tr = tracks[i]
        if (tr.mode === 'hidden') {
          tr.addEventListener('cuechange', syncTextTracks)
          boundTracks.push(tr)
        }
      }
    }

    bindCueListeners()
    const onAddTrack = () => {
      syncTextTracks()
      bindCueListeners()
    }
    tracks.addEventListener('addtrack', onAddTrack)
    return () => {
      tracks.removeEventListener('addtrack', onAddTrack)
      while (boundTracks.length) {
        boundTracks.pop()?.removeEventListener('cuechange', syncTextTracks)
      }
    }
  }, [syncTextTracks, availableTracks, hasSecondarySub, currentSource?.id])

  // Verified-origin postMessage listener for embed servers (MegaPlay / VidSrc)
  useEffect(() => {
    if (!isEmbed || !currentSource) return
    const embedSrc = currentSource.embedUrl || currentSource.url
    if (!embedSrc) return

    let expectedOrigin = ''
    try {
      expectedOrigin = new URL(embedSrc, window.location.origin).origin
    } catch {
      return
    }

    const onMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== expectedOrigin) return
      try {
        const msg =
          typeof event.data === 'string'
            ? (JSON.parse(event.data) as Record<string, unknown>)
            : (event.data as Record<string, unknown>)
        if (!msg || typeof msg !== 'object') return

        if (msg.type === 'watching-log') {
          const ct = Number(msg.currentTime ?? 0)
          const dur = Number(msg.duration ?? 0)
          if (Number.isFinite(ct) && ct >= 0) {
            setCurrentTime(ct)
            const effectiveDur = Number.isFinite(dur) && dur > 0 ? dur : total
            if (Number.isFinite(dur) && dur > 0) setDurationSec(dur)
            latestTimeRef.current = { currentTime: ct, duration: effectiveDur }
            if (Math.abs(ct - lastSavedTickRef.current) >= 5) {
              lastSavedTickRef.current = ct
              const nowMs = Date.now()
              const shouldSyncCloud = nowMs - lastCloudSyncRef.current >= 15_000
              if (shouldSyncCloud) lastCloudSyncRef.current = nowMs
              userActions.saveWatchProgress(
                {
                  animeId,
                  episode,
                  title,
                  episodeTitle,
                  thumbnail: poster,
                  cover,
                  banner: poster,
                  color,
                  currentTime: ct,
                  duration: effectiveDur,
                  totalEpisodes: totalEpisodes ?? null,
                  category: audio,
                  malId: malId ?? null,
                },
                false,
                { skipCloudSync: !shouldSyncCloud },
              )
            }
          }
        }

        if (msg.event === 'complete' && nextHref && autoNext) {
          router.push(nextHref)
        }
      } catch {
        // Ignore malformed messages
      }
    }

    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [isEmbed, currentSource, animeId, episode, title, episodeTitle, poster, cover, color, total, nextHref, autoNext, router])

  const wake = useCallback(() => {
    setIdle(false)
    clearTimeout(idleTimer.current)
    idleTimer.current = setTimeout(() => {
      setIdle(true)
      setOpenMenu(null)
    }, 2500)
  }, [])

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video || isEmbed) return
    if (partyBridge && !partyBridge.canControl) {
      setGestureHud('Host controls playback')
      setTimeout(() => setGestureHud(null), 900)
      return
    }
    if (video.paused) {
      video.play().catch(() => {})
      partyBridge?.onUserPlay(video.currentTime || 0)
    } else {
      video.pause()
      partyBridge?.onUserPause(video.currentTime || 0)
    }
    wake()
  }, [isEmbed, partyBridge, wake])

  const seekTo = useCallback(
    (sec: number, skipPartyBroadcast = false) => {
      if (partyBridge && !partyBridge.canControl) {
        setGestureHud('Host controls playback')
        setTimeout(() => setGestureHud(null), 900)
        return
      }
      const video = videoRef.current
      const effectiveTotal =
        video && Number.isFinite(video.duration) && video.duration > 0 ? video.duration : total
      const clamped = Math.min(Math.max(0, effectiveTotal), Math.max(0, sec))
      setCurrentTime(clamped)
      if (video && !isEmbed) {
        try {
          video.currentTime = clamped
        } catch {
          // Ignore seek errors while media metadata is mid-swap
        }
      }
      if (!skipPartyBroadcast) {
        partyBridge?.onUserSeek(clamped)
      }
      wake()
    },
    [isEmbed, partyBridge, total, wake]
  )

  const seekBy = useCallback(
    (delta: number) => {
      const base = videoRef.current && !isEmbed ? videoRef.current.currentTime : currentTime
      seekTo(base + delta)
    },
    [currentTime, isEmbed, seekTo]
  )

  // Register HTMLVideoElement with Watch Party sync engine
  useEffect(() => {
    if (!partyBridge) return
    partyBridge.onRegisterVideo(isEmbed ? null : videoRef.current)
    return () => partyBridge.onRegisterVideo(null)
  }, [currentSource?.id, isEmbed, partyBridge])

  // Next episode 10s countdown ring in the last 20 seconds (disabled during party mode)
  const inEndWindow =
    !partyBridge && Boolean(nextHref) && total - currentTime <= 20 && currentTime > 10 && !nextCancelled && autoNext
  useEffect(() => {
    if (!inEndWindow) {
      setNextCountdown(null)
      return
    }
    setNextCountdown((prev) => (prev === null ? 10 : prev))
    const id = setInterval(() => {
      setNextCountdown((c) => {
        if (c === null) return null
        if (c <= 1) {
          if (nextHref) router.push(nextHref)
          return 0
        }
        return c - 1
      })
    }, 1000)
    return () => clearInterval(id)
  }, [inEndWindow, nextHref, router])

  const fullscreen = useCallback(async () => {
    const el = frameRef.current
    if (!el) return
    if (document.fullscreenElement) await document.exitFullscreen()
    else {
      await el.requestFullscreen().catch(() => {})
      const orientation = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }
      orientation.lock?.('landscape').catch(() => {})
    }
  }, [])

  const togglePiP = useCallback(async () => {
    const video = videoRef.current
    if (!video || isEmbed || !('pictureInPictureEnabled' in document)) return
    if (document.pictureInPictureElement) await document.exitPictureInPicture().catch(() => {})
    else {
      await video.play().catch(() => {})
      await video.requestPictureInPicture().catch(() => {})
    }
  }, [isEmbed])

  const captureFrame = useCallback(() => {
    const video = videoRef.current
    if (!video || isEmbed || video.readyState < 2) {
      setGestureHud('Play or load a direct stream first')
      clearTimeout(snapTimerRef.current)
      snapTimerRef.current = setTimeout(() => setGestureHud(null), 1600)
      return
    }

    const width = video.videoWidth || 1280
    const height = video.videoHeight || 720
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    try {
      ctx.drawImage(video, 0, 0, width, height)

      // Light Table cel watermark pill (bottom-left)
      const scale = Math.max(0.75, Math.min(1.35, width / 1280))
      const fontSize = Math.round(16 * scale)
      const padX = Math.round(14 * scale)
      const padY = Math.round(8 * scale)
      const margin = Math.round(20 * scale)
      const safeTitle = title.length > 34 ? `${title.slice(0, 31)}...` : title
      const stampText = `NYANIME · ${safeTitle} · EP ${episode} · ${formatClock(video.currentTime)}`

      ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`
      const textWidth = ctx.measureText(stampText).width
      const boxW = Math.min(width - margin * 2, textWidth + padX * 2)
      const boxH = fontSize + padY * 2
      const boxX = margin
      const boxY = height - margin - boxH

      ctx.fillStyle = 'rgba(13, 16, 20, 0.8)'
      ctx.fillRect(boxX, boxY, boxW, boxH)
      ctx.fillStyle = '#4F7CF6'
      ctx.fillRect(boxX, boxY, Math.max(3, Math.round(3 * scale)), boxH)
      ctx.fillStyle = '#ECE8DF'
      ctx.textBaseline = 'middle'
      ctx.fillText(stampText, boxX + padX, boxY + boxH / 2, boxW - padX * 2)

      // Verify pixel readability before download trigger (throws SecurityError if CORS-tainted)
      const dataUrl = canvas.toDataURL('image/png')
      const slug = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'anime'
      const timeTag = formatClock(video.currentTime).replace(':', '-')
      const link = document.createElement('a')
      link.href = dataUrl
      link.download = `${slug}-ep-${episode}-${timeTag}.png`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)

      setShutterFlash(true)
      setGestureHud(`Cel frame saved · ${formatClock(video.currentTime)}`)
      clearTimeout(snapTimerRef.current)
      snapTimerRef.current = setTimeout(() => {
        setShutterFlash(false)
        setGestureHud(null)
      }, 1500)
    } catch {
      setGestureHud('Cross-origin stream blocked frame capture')
      clearTimeout(snapTimerRef.current)
      snapTimerRef.current = setTimeout(() => setGestureHud(null), 1800)
    }
  }, [episode, isEmbed, title])

  useEffect(() => {
    return () => {
      if (snapTimerRef.current) clearTimeout(snapTimerRef.current)
    }
  }, [])

  // Keyboard controls (disabled inside cross-origin embed)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEmbed) return
      const target = e.target as HTMLElement
      if (target.closest('input, textarea, [contenteditable]')) return
      const key = e.key.toLowerCase()
      if (key === ' ' || key === 'k') {
        e.preventDefault()
        togglePlay()
      } else if (key === 'j') seekBy(-10)
      else if (key === 'l') seekBy(10)
      else if (e.key === 'ArrowLeft') seekBy(-5)
      else if (e.key === 'ArrowRight') seekBy(5)
      else if (e.key === 'ArrowUp') {
        e.preventDefault()
        setVolume((v) => Math.min(1, +(v + 0.1).toFixed(2)))
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        setVolume((v) => Math.max(0, +(v - 0.1).toFixed(2)))
      } else if (key >= '0' && key <= '9') {
        seekTo((Number(key) / 10) * total)
      } else if (key === 'f') fullscreen()
      else if (key === 'm') setMuted((m) => !m)
      else if (key === 'c') captureFrame()
      else if (key === 'n' && nextHref) router.push(nextHref)
      else if (e.key === '?') setHelp((h) => !h)
      else if (key === 'escape') {
        setHelp(false)
        setOpenMenu(null)
        setReportOpen(false)
      } else return
      wake()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [captureFrame, fullscreen, isEmbed, nextHref, router, seekBy, seekTo, togglePlay, total, wake])

  // Mobile gestures: double-tap seek, vertical swipe volume/brightness, long-press 2x speed
  const onStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isEmbed) return
    if ((e.target as HTMLElement).closest('button, input, [role="dialog"]')) return
    wake()
    if (e.pointerType !== 'touch') return
    const rect = e.currentTarget.getBoundingClientRect()
    const side: 'left' | 'right' = e.clientX - rect.left < rect.width / 2 ? 'left' : 'right'
    const now = Date.now()
    if (now - lastTap.current.time < 280 && lastTap.current.side === side) {
      seekBy(side === 'left' ? -10 : 10)
      setRipple({ side, key: now })
      setTimeout(() => setRipple(null), 500)
      lastTap.current = { time: 0, side }
      return
    }
    lastTap.current = { time: now, side }
    touchStart.current = { x: e.clientX, y: e.clientY, vol: volume, bri: brightness, active: false }
    clearTimeout(holdTimer.current)
    holdTimer.current = setTimeout(() => {
      setBoost2x(true)
      setGestureHud('2x speed')
    }, 360)
  }

  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = touchStart.current
    if (!start || e.pointerType !== 'touch' || isEmbed) return
    const dy = start.y - e.clientY
    const dx = Math.abs(e.clientX - start.x)
    if (Math.abs(dy) > 14 && Math.abs(dy) > dx) {
      clearTimeout(holdTimer.current)
      start.active = true
      const rect = e.currentTarget.getBoundingClientRect()
      const rightSide = start.x - rect.left >= rect.width / 2
      const delta = dy / 180
      if (rightSide) {
        const nextVol = Math.min(1, Math.max(0, start.vol + delta))
        setVolume(nextVol)
        setMuted(nextVol === 0)
        setGestureHud(`Volume ${Math.round(nextVol * 100)}%`)
      } else {
        const nextBri = Math.min(1.4, Math.max(0.4, start.bri + delta))
        setBrightness(nextBri)
        setGestureHud(`Brightness ${Math.round(nextBri * 100)}%`)
      }
    }
  }

  const onStagePointerUp = () => {
    clearTimeout(holdTimer.current)
    touchStart.current = null
    if (boost2x) setBoost2x(false)
    setTimeout(() => setGestureHud(null), 650)
  }

  const hideChrome = playing && idle && !openMenu && !help
  const showSkipIntro =
    skipIntroEnabled &&
    !isEmbed &&
    stage.status === 'ready' &&
    hasIntro &&
    currentTime >= introStart &&
    currentTime < introEnd - 1
  const showSkipOutro =
    skipIntroEnabled &&
    !isEmbed &&
    stage.status === 'ready' &&
    hasOutro &&
    total > 60 &&
    currentTime >= outroStart &&
    currentTime < Math.min(outroEnd, total - 5)
  const pct = total > 0 ? Math.min(100, (currentTime / total) * 100) : 0
  const currentQualityLabel = qualityOptions.find((q) => q.level === selectedLevel)?.label ?? 'Auto'

  return (
    <div className={cn('flex flex-col gap-4', lightsOff && 'relative z-40')}>
      {lightsOff ? (
        <div
          aria-hidden
          onClick={() => setLightsOff(false)}
          className="fixed inset-0 z-30 bg-[#050709]/92 transition-opacity duration-300"
        />
      ) : null}

      <div className={cn('relative', lightsOff && 'z-40')}>
        <Crosshairs inset={-14} className="hidden md:block" />
        <div
          ref={frameRef}
          data-lenis-prevent
          onPointerMove={wake}
          onPointerDown={onStagePointerDown}
          onPointerMoveCapture={onStagePointerMove}
          onPointerUp={onStagePointerUp}
          onPointerCancel={onStagePointerUp}
          className={cn(
            'group relative mx-auto aspect-video max-h-[80dvh] w-full select-none overflow-hidden rounded-lg bg-[#0D1014] ring-1 ring-rule',
            !isEmbed && hideChrome && 'cursor-none'
          )}
        >
          {/* Poster backdrop while connecting or paused without active frame */}
          {!isEmbed && poster && stage.status !== 'ready' ? (
            <div className="absolute inset-0" style={{ filter: `brightness(${brightness})` }}>
              <Image
                src={poster}
                alt={`${title} episode ${episode}`}
                fill
                priority
                sizes="(min-width: 1024px) 70vw, 100vw"
                className="object-cover opacity-40"
              />
            </div>
          ) : null}

          {isEmbed && currentSource ? (
            <iframe
              key={currentSource.id}
              src={currentSource.embedUrl || currentSource.url}
              title={`${title} Episode ${episode}`}
              sandbox="allow-scripts allow-same-origin allow-forms allow-presentation"
              allowFullScreen
              allow="autoplay; fullscreen; picture-in-picture; encrypted-media; screen-wake-lock"
              referrerPolicy="origin"
              className="h-full w-full border-0"
            />
          ) : (
            <video
              key={currentSource?.id || 'player'}
              ref={videoRef}
              playsInline
              crossOrigin="anonymous"
              onClick={togglePlay}
              onLoadedMetadata={(e) => {
                const vid = e.currentTarget
                if (Number.isFinite(vid.duration) && vid.duration > 0) {
                  setDurationSec(vid.duration)
                }
                if (!restoredProgressRef.current && resumeTimeRef.current > 2) {
                  restoredProgressRef.current = true
                  vid.currentTime = resumeTimeRef.current
                }
                setStage({ status: 'ready', label: 'Ready' })
              }}
              onCanPlay={() => {
                if (bufferingTimerRef.current) {
                  clearTimeout(bufferingTimerRef.current)
                  bufferingTimerRef.current = null
                }
                setStage((s) => (s.status === 'failed' ? s : { status: 'ready', label: 'Ready' }))
              }}
              onWaiting={() => {
                if (bufferingTimerRef.current) clearTimeout(bufferingTimerRef.current)
                bufferingTimerRef.current = setTimeout(() => {
                  setStage((s) => (s.status === 'ready' ? { status: 'buffering', label: 'Buffering...' } : s))
                }, 350)
              }}
              onPlaying={() => {
                if (bufferingTimerRef.current) {
                  clearTimeout(bufferingTimerRef.current)
                  bufferingTimerRef.current = null
                }
                setPlaying(true)
                setStage({ status: 'ready', label: 'Ready' })
              }}
              onPlay={() => setPlaying(true)}
              onPause={(e) => {
                setPlaying(false)
                const vid = e.currentTarget
                const ct = vid.currentTime
                const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : total
                if (ct > 2 && !completedSent.current) {
                  lastSavedTickRef.current = ct
                  lastCloudSyncRef.current = Date.now()
                  userActions.saveWatchProgress(
                    {
                      animeId,
                      episode,
                      title,
                      episodeTitle,
                      thumbnail: poster,
                      cover,
                      banner: poster,
                      color,
                      currentTime: ct,
                      duration: dur,
                      totalEpisodes: totalEpisodes ?? null,
                      category: audio,
                      malId: malId ?? null,
                    },
                    false,
                  )
                }
              }}
              onTimeUpdate={(e) => {
                const vid = e.currentTarget
                const ct = vid.currentTime
                const dur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : total
                setCurrentTime(ct)
                latestTimeRef.current = { currentTime: ct, duration: dur }
                if (Math.abs(ct - lastSavedTickRef.current) >= 5 && ct > 2) {
                  lastSavedTickRef.current = ct
                  const nowMs = Date.now()
                  const shouldSyncCloud = nowMs - lastCloudSyncRef.current >= 15_000
                  if (shouldSyncCloud) lastCloudSyncRef.current = nowMs
                  userActions.saveWatchProgress(
                    {
                      animeId,
                      episode,
                      title,
                      episodeTitle,
                      thumbnail: poster,
                      cover,
                      banner: poster,
                      color,
                      currentTime: ct,
                      duration: dur,
                      totalEpisodes: totalEpisodes ?? null,
                      category: audio,
                      malId: malId ?? null,
                    },
                    false,
                    { skipCloudSync: !shouldSyncCloud },
                  )
                }
              }}
              onEnded={() => {
                setPlaying(false)
                if (!completedSent.current) {
                  completedSent.current = true
                  lastCloudSyncRef.current = Date.now()
                  userActions.saveWatchProgress(
                    {
                      animeId,
                      episode,
                      title,
                      episodeTitle,
                      thumbnail: poster,
                      cover,
                      banner: poster,
                      color,
                      currentTime: total,
                      duration: total,
                      totalEpisodes: totalEpisodes ?? null,
                      category: audio,
                      malId: malId ?? null,
                    },
                    true,
                  )
                }
              }}
              onError={() => {
                if (!hlsActiveRef.current) failoverToNextSource()
              }}
              style={{ filter: `brightness(${brightness})` }}
              className="h-full w-full object-contain"
            >
              {availableTracks.map((track) => (
                <track
                  key={`${currentSource?.id || 'src'}:${track.src}`}
                  kind="subtitles"
                  label={track.lang}
                  srcLang={track.lang.slice(0, 2).toLowerCase()}
                  src={track.src}
                />
              ))}
            </video>
          )}

          {/* Watch Together Exposure Notes overlay (timed cel danmaku) */}
          {partyBridge && !isEmbed ? (
            <ExposureNotesOverlay
              marks={partyBridge.exposureMarks}
              currentTime={currentTime}
              enabled={partyBridge.exposureEnabled}
            />
          ) : null}

          {/* Dual-subtitle stacked non-overlapping captions when secondary subtitle is enabled */}
          {!isEmbed && hasSecondarySub ? (
            <div className="pointer-events-none absolute inset-0 z-10 flex flex-col justify-between p-4 text-center">
              <div className="flex flex-col items-center gap-1">
                {dualCues.secondary.map((line, i) => (
                  <span
                    key={`sec-${i}`}
                    className="max-w-2xl whitespace-pre-line rounded bg-[#0D1014]/80 px-3 py-1 text-sm text-[#ECE8DF]/90 shadow"
                  >
                    {line}
                  </span>
                ))}
              </div>
              <div
                className={cn(
                  'flex flex-col items-center gap-1 transition-[margin] duration-200',
                  hideChrome ? 'mb-2' : 'mb-14'
                )}
              >
                {dualCues.primary.map((line, i) => (
                  <span
                    key={`pri-${i}`}
                    className="max-w-2xl whitespace-pre-line rounded bg-[#0D1014]/88 px-3.5 py-1.5 text-base font-medium text-[#ECE8DF] shadow md:text-lg"
                  >
                    {line}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {/* Center loading / error / play prompt */}
          {!isEmbed && stage.status !== 'ready' ? (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center">
              <div
                className="pointer-events-auto flex flex-col items-center gap-3 rounded-lg border border-rule bg-[#0D1014]/90 px-5 py-4"
                aria-live="polite"
              >
                <span className="flex items-center gap-2 text-sm text-[#ECE8DF]">
                  <span
                    className={cn(
                      'size-2 rounded-full',
                      stage.status === 'failed' ? 'bg-destructive' : 'peg-live bg-blueline'
                    )}
                    aria-hidden
                  />
                  {stage.label}
                </span>
                {currentSource ? (
                  <span className="text-sm text-[#8A94A3]">{`${currentSource.label} · ${currentQualityLabel}`}</span>
                ) : null}
                {stage.status === 'failed' ? (
                  <button
                    type="button"
                    onClick={() => setResolveAttempt((n) => n + 1)}
                    className="press flex h-10 items-center gap-2 rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)]"
                  >
                    <RefreshCw className="size-4" aria-hidden />
                    Retry stream
                  </button>
                ) : null}
              </div>
            </div>
          ) : !isEmbed && !playing && stage.status === 'ready' ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <button
                type="button"
                onClick={togglePlay}
                aria-label="Play"
                className="press pointer-events-auto flex size-16 items-center justify-center rounded-full bg-[#ECE8DF] text-[#0D1014] shadow-lg md:size-20"
              >
                <Play className="ml-1 size-7 fill-current" aria-hidden />
              </button>
            </div>
          ) : null}

          {/* Double-tap ripple feedback */}
          {ripple ? (
            <div
              key={ripple.key}
              className={cn(
                'pointer-events-none absolute inset-y-0 flex w-1/2 items-center justify-center bg-blueline/15',
                ripple.side === 'left' ? 'left-0 rounded-r-full' : 'right-0 rounded-l-full'
              )}
            >
              <span className="rounded-full bg-[#0D1014]/80 px-3 py-1.5 font-condensed text-sm text-[#ECE8DF]">
                {ripple.side === 'left' ? '-10s' : '+10s'}
              </span>
            </div>
          ) : null}

          {/* Light Table cel snap shutter flash */}
          {shutterFlash ? (
            <div aria-hidden className="pointer-events-none absolute inset-0 z-30 bg-[#ECE8DF]/45 transition-opacity duration-200" />
          ) : null}

          {/* Mobile swipe / 2x speed HUD */}
          {gestureHud ? (
            <div className="pointer-events-none absolute left-1/2 top-5 -translate-x-1/2 rounded-full border border-rule bg-[#0D1014]/85 px-3 py-1 font-condensed text-sm text-[#ECE8DF]">
              {gestureHud}
            </div>
          ) : null}

          {/* Skip Intro / Skip Outro */}
          {showSkipIntro || showSkipOutro ? (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation()
                const skipTarget = showSkipIntro
                  ? Math.min(total > 1 ? total - 1 : introEnd, introEnd)
                  : Math.min(total > 1 ? total - 1 : outroEnd, outroEnd)
                seekTo(skipTarget, true)
                partyBridge?.onUserSkipIntro(skipTarget)
                setGestureHud(showSkipIntro ? 'Skipped intro' : 'Skipped outro')
                setTimeout(() => setGestureHud(null), 900)
              }}
              className={cn(
                'press pointer-events-auto absolute right-4 z-30 flex h-11 items-center gap-1.5 rounded-md border border-[#ECE8DF]/35 bg-[#0D1014]/90 px-4 text-sm font-medium text-[#ECE8DF] shadow-lg backdrop-blur-sm hover:border-blueline',
                hideChrome ? 'bottom-5' : 'bottom-20'
              )}
            >
              <FastForward className="size-4 text-blueline" aria-hidden />
              {showSkipIntro ? 'Skip Intro' : 'Skip Outro'}
            </button>
          ) : null}

          {/* Next episode 10s countdown ring */}
          {nextCountdown !== null && nextHref ? (
            <div className="acetate pointer-events-auto absolute bottom-20 right-4 z-30 flex items-center gap-3 rounded-lg border border-rule p-3">
              <svg className="size-9 -rotate-90" viewBox="0 0 36 36" aria-hidden>
                <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-rule" />
                <circle
                  cx="18"
                  cy="18"
                  r="15"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeDasharray="94.2"
                  strokeDashoffset={(94.2 * (10 - nextCountdown)) / 10}
                  className="text-blueline transition-[stroke-dashoffset] duration-1000 linear"
                />
              </svg>
              <div className="flex flex-col">
                <span className="text-sm font-medium text-paper">{`Next EP in ${nextCountdown}s`}</span>
                <div className="flex gap-2 pt-1">
                  <Link href={nextHref} prefetch={false} className="text-sm font-medium text-blueline hover:underline">
                    Play now
                  </Link>
                  <button type="button" onClick={() => setNextCancelled(true)} className="text-sm text-graphite hover:text-paper">
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {/* Bottom controls bar (hidden when inside cross-origin embed) */}
          {!isEmbed ? (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                'pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 px-3 pb-3 pt-10 transition-opacity duration-300',
                hideChrome ? 'opacity-0' : 'opacity-100'
              )}
              style={{ background: 'linear-gradient(to top, rgb(13 16 20 / 0.94), transparent)' }}
            >
              {/* Interactive seek bar with intro/outro ticks */}
              <div className={cn('relative flex h-5 items-center', hideChrome ? 'pointer-events-none' : 'pointer-events-auto')}>
                <div className="relative h-1.5 w-full rounded-full bg-[#ECE8DF]/20">
                  <span className="absolute inset-y-0 left-0 rounded-full bg-blueline" style={{ width: `${pct}%` }} />
                  {hasIntro && total > 0 ? (
                    <span
                      className="absolute -top-1 h-3.5 w-px bg-[#ECE8DF]/75"
                      style={{ left: `${Math.min(100, (introEnd / total) * 100)}%` }}
                      title="Intro ends"
                    />
                  ) : null}
                  {hasOutro && total > 0 ? (
                    <span
                      className="absolute -top-1 h-3.5 w-px bg-[#ECE8DF]/75"
                      style={{ left: `${Math.min(100, (outroStart / total) * 100)}%` }}
                      title="Outro starts"
                    />
                  ) : null}
                  {partyBridge && total > 0
                    ? partyBridge.exposureMarks.slice(-36).map((mark) => (
                        <span
                          key={`tick-${mark.id}`}
                          className="absolute -top-1 h-3.5 w-1 -translate-x-1/2 rounded-full bg-blueline/90 ring-1 ring-[#0D1014]"
                          style={{ left: `${Math.min(100, Math.max(0, (mark.videoTimeSec / total) * 100))}%` }}
                          title={`${formatClock(mark.videoTimeSec)} · ${mark.name}: ${mark.text}`}
                        />
                      ))
                    : null}
                </div>
                <input
                  type="range"
                  min={0}
                  max={total}
                  step={1}
                  value={Math.floor(currentTime)}
                  onChange={(e) => seekTo(Number(e.target.value))}
                  aria-label="Seek timeline"
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
              </div>

              <div className={cn('relative flex items-center gap-1 text-[#ECE8DF]', hideChrome ? 'pointer-events-none' : 'pointer-events-auto')}>
                <ControlButton label={playing ? 'Pause' : 'Play'} onClick={togglePlay}>
                  {playing ? <Pause className="size-5" aria-hidden /> : <Play className="size-5" aria-hidden />}
                </ControlButton>
                <ControlButton label="Back 10 seconds" onClick={() => seekBy(-10)}>
                  <RotateCcw className="size-5" aria-hidden />
                </ControlButton>
                <ControlButton label="Forward 10 seconds" onClick={() => seekBy(10)}>
                  <RotateCw className="size-5" aria-hidden />
                </ControlButton>
                <ControlButton label={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted((m) => !m)}>
                  {muted || volume === 0 ? <VolumeX className="size-5" aria-hidden /> : <Volume2 className="size-5" aria-hidden />}
                </ControlButton>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={muted ? 0 : volume}
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    setVolume(v)
                    setMuted(v === 0)
                  }}
                  aria-label="Volume"
                  className="hidden h-1.5 w-20 cursor-pointer accent-[#5B8CFF] md:block"
                />
                <span className="ml-2 hidden font-condensed text-sm text-[#ECE8DF]/85 tabular sm:inline">
                  {`${formatClock(currentTime)} / ${formatClock(total)}`}
                </span>
                <span className="ml-auto" />

                <ControlButton label="Subtitles" onClick={() => setOpenMenu((m) => (m === 'cc' ? null : 'cc'))}>
                  <Captions className={cn('size-5', subtitle !== 'Off' && availableTracks.length > 0 && 'text-blueline')} aria-hidden />
                </ControlButton>
                <ControlButton label="Quality" className="hidden sm:flex" onClick={() => setOpenMenu((m) => (m === 'quality' ? null : 'quality'))}>
                  <Sliders className="size-5" aria-hidden />
                </ControlButton>
                <ControlButton label="Playback speed" className="hidden sm:flex" onClick={() => setOpenMenu((m) => (m === 'speed' ? null : 'speed'))}>
                  <Gauge className={cn('size-5', speed !== 1 && 'text-blueline')} aria-hidden />
                </ControlButton>
                <ControlButton label="Picture in picture" className="hidden sm:flex" onClick={togglePiP}>
                  <PictureInPicture2 className="size-5" aria-hidden />
                </ControlButton>
                <ControlButton label="Fullscreen" onClick={fullscreen}>
                  <Maximize className="size-5" aria-hidden />
                </ControlButton>

                {openMenu ? (
                  <div className="acetate absolute bottom-12 right-0 z-30 flex max-h-72 min-w-44 flex-col overflow-y-auto rounded-lg border border-rule p-1 text-paper">
                    {openMenu === 'cc' ? (
                      <>
                        <span className="px-3 py-1 font-condensed text-xs uppercase tracking-wide text-graphite">
                          Primary
                        </span>
                        {subtitleOptions.map((opt) => (
                          <button
                            key={`pri-${opt}`}
                            type="button"
                            onClick={() => {
                              userSubChoiceRef.current = true
                              setSubtitle(opt)
                              if (opt === 'Off' || opt === secondarySubtitle) {
                                setSecondarySubtitle('Off')
                              }
                              setOpenMenu(null)
                            }}
                            className="press flex h-9 shrink-0 items-center justify-between gap-3 rounded px-3 text-sm hover:bg-ink-0/60"
                          >
                            <span className="truncate">{opt}</span>
                            {subtitle === opt ? <Check className="size-4 shrink-0 text-blueline" aria-hidden /> : null}
                          </button>
                        ))}
                        {availableTracks.length >= 2 && subtitle !== 'Off' ? (
                          <>
                            <span className="mt-1 border-t border-rule px-3 pb-1 pt-2 font-condensed text-xs uppercase tracking-wide text-graphite">
                              Secondary
                            </span>
                            {['Off', ...availableTracks.map((t) => t.lang).filter((l) => l !== subtitle)].map(
                              (opt) => (
                                <button
                                  key={`sec-${opt}`}
                                  type="button"
                                  onClick={() => {
                                    setSecondarySubtitle(opt)
                                    setOpenMenu(null)
                                  }}
                                  className="press flex h-9 shrink-0 items-center justify-between gap-3 rounded px-3 text-sm hover:bg-ink-0/60"
                                >
                                  <span className="truncate">{opt}</span>
                                  {secondarySubtitle === opt ? (
                                    <Check className="size-4 shrink-0 text-blueline" aria-hidden />
                                  ) : null}
                                </button>
                              )
                            )}
                          </>
                        ) : null}
                      </>
                    ) : null}
                    {openMenu === 'quality'
                      ? qualityOptions.map((opt) => (
                          <button
                            key={opt.level}
                            type="button"
                            onClick={() => {
                              setSelectedLevel(opt.level)
                              if (hlsRef.current) hlsRef.current.currentLevel = opt.level
                              setOpenMenu(null)
                            }}
                            className="press flex h-9 items-center justify-between rounded px-3 text-sm hover:bg-ink-0/60"
                          >
                            {opt.label}
                            {selectedLevel === opt.level ? <Check className="size-4 text-blueline" aria-hidden /> : null}
                          </button>
                        ))
                      : null}
                    {openMenu === 'speed'
                      ? SPEEDS.map((opt) => (
                          <button
                            key={opt}
                            type="button"
                            onClick={() => {
                              if (partyBridge && !partyBridge.canControl) {
                                setGestureHud('Host controls playback')
                                setTimeout(() => setGestureHud(null), 900)
                                setOpenMenu(null)
                                return
                              }
                              setSpeed(opt)
                              partyBridge?.onUserRateChange(opt)
                              setOpenMenu(null)
                            }}
                            className="press flex h-9 items-center justify-between rounded px-3 text-sm tabular hover:bg-ink-0/60"
                          >
                            {`${opt}x`}
                            {speed === opt ? <Check className="size-4 text-blueline" aria-hidden /> : null}
                          </button>
                        ))
                      : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <AnimatePresence>
            {help ? (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 z-30 flex items-center justify-center bg-[#0D1014]/92 p-6"
                role="dialog"
                aria-label="Keyboard shortcuts"
              >
                <div className="flex w-full max-w-sm flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <p className="font-condensed text-lg font-semibold uppercase text-[#ECE8DF]">Shortcuts</p>
                    <button
                      type="button"
                      aria-label="Close shortcuts"
                      onClick={() => setHelp(false)}
                      className="press flex size-11 items-center justify-center text-[#ECE8DF]"
                    >
                      <X className="size-5" aria-hidden />
                    </button>
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
                    {SHORTCUTS.map(([k, v]) => (
                      <div key={k} className="contents">
                        <dt className="font-condensed text-[#ECE8DF] tabular">{k}</dt>
                        <dd className="text-[#8A94A3]">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </motion.div>
            ) : null}
          </AnimatePresence>
        </div>
      </div>

      {/* Server selector + controls strip */}
      <div className={cn('relative flex flex-wrap items-center justify-between gap-3', lightsOff && 'z-40')}>
        <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Server">
          {sources.length === 0 || sources.some((s) => s.type !== 'torrent') ? (
            <div className="flex flex-wrap rounded-md border border-rule bg-ink-1 p-0.5">
              {(sources.length > 0
                ? sources.map((s, idx) => ({ s, idx })).filter(({ s }) => s.type !== 'torrent')
                : [{ s: { id: 'loading', label: 'Server 1' }, idx: 0 }]
              ).map(({ s, idx }) => {
                const active = sourceIndex === idx
                const dotClass =
                  active && stage.status === 'ready'
                    ? 'bg-blueline'
                    : active && stage.status === 'failed'
                      ? 'bg-destructive'
                      : active
                        ? 'bg-paper/80 peg-live'
                        : 'bg-graphite/60'
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={sources.length === 0}
                    onClick={() => switchSourceIndex(idx)}
                    className={cn(
                      'press flex h-9 items-center gap-2 rounded-sm px-3 text-sm disabled:opacity-60',
                      active ? 'bg-ink-0 text-paper' : 'text-graphite hover:text-paper'
                    )}
                  >
                    <span className={cn('size-2 rounded-full', dotClass)} aria-hidden />
                    {s.label}
                  </button>
                )
              })}
            </div>
          ) : null}

          {sources
            .map((s, idx) => ({ s, idx }))
            .filter(({ s }) => s.type === 'torrent')
            .map(({ s, idx }) => {
              const active = sourceIndex === idx
              const dotClass =
                active && stage.status === 'ready'
                  ? 'bg-blueline'
                  : active && stage.status === 'failed'
                    ? 'bg-destructive'
                    : active
                      ? 'bg-paper/80 peg-live'
                      : 'bg-graphite/60'
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => switchSourceIndex(idx)}
                  className={cn(
                    'press flex h-9 items-center gap-2 rounded-md border px-3 text-sm',
                    active
                      ? 'border-blueline/60 bg-ink-0 text-paper'
                      : 'border-rule bg-ink-1 text-graphite hover:text-paper'
                  )}
                >
                  <span className={cn('size-2 rounded-full', dotClass)} aria-hidden />
                  {s.label}
                </button>
              )
            })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={autoNext}
            onClick={() => userActions.updatePlayback({ autoNext: !autoNext })}
            className="press flex h-9 items-center gap-2 rounded-md border border-rule bg-ink-1 px-3 text-sm text-paper"
          >
            <span>Auto-next</span>
            <span className={cn('size-2 rounded-full', autoNext ? 'bg-blueline' : 'bg-graphite')} aria-hidden />
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={dub}
            onClick={() => {
              const nextAudio = dub ? 'sub' : 'dub'
              userActions.updatePlayback({ audio: nextAudio })
              partyBridge?.onUserAudioChange(nextAudio)
            }}
            className="press flex h-9 items-center gap-2 rounded-md border border-rule bg-ink-1 px-3 text-sm text-paper"
          >
            <span className={!dub ? 'text-blueline' : 'text-graphite'}>Sub</span>
            <span className="text-graphite">/</span>
            <span className={dub ? 'text-blueline' : 'text-graphite'}>Dub</span>
          </button>

          {!partyBridge ? (
            <button
              type="button"
              disabled={creatingParty}
              onClick={async () => {
                if (creatingParty) return
                setCreatingParty(true)
                try {
                  const { room } = await createPartyRoom({
                    animeId,
                    malId,
                    title,
                    episode,
                    totalEpisodes,
                    audio,
                    poster: poster || cover,
                    basePositionSec: Math.floor(videoRef.current?.currentTime || currentTime || 0),
                    isPublic: false,
                    hostName: userState.signedIn ? userState.user.name : 'Animator Host',
                  })
                  router.push(`/party/${room.roomId}`)
                } catch {
                  setCreatingParty(false)
                  setGestureHud('Watch Party server unavailable')
                  setTimeout(() => setGestureHud(null), 1600)
                }
              }}
              className="press flex h-9 items-center gap-1.5 rounded-md border border-blueline/50 bg-blueline/10 px-3 text-sm text-paper hover:bg-blueline/20 disabled:opacity-50"
            >
              <Users className="size-4 text-blueline" aria-hidden />
              {creatingParty ? 'Starting...' : 'Watch Party'}
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setLightsOff((l) => !l)}
            aria-pressed={lightsOff}
            className={cn(
              'press flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm',
              lightsOff ? 'border-blueline bg-blueline/15 text-paper' : 'border-rule bg-ink-1 text-graphite hover:text-paper'
            )}
          >
            <Lightbulb className="size-4" aria-hidden />
            Lights off
          </button>

          {!isEmbed ? (
            <button
              type="button"
              onClick={captureFrame}
              title="Download Light Table cel frame PNG (C)"
              className="press flex h-9 items-center gap-1.5 rounded-md border border-rule bg-ink-1 px-3 text-sm text-graphite hover:text-paper"
            >
              <Camera className="size-4" aria-hidden />
              Snap Frame
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setReportOpen(true)}
            className="press flex h-9 items-center gap-1.5 rounded-md border border-rule bg-ink-1 px-3 text-sm text-graphite hover:text-paper"
          >
            <AlertTriangle className="size-4" aria-hidden />
            Report issue
          </button>

          <button type="button" onClick={() => setHelp(true)} className="px-2 text-sm text-graphite hover:text-paper">
            Shortcuts (?)
          </button>
        </div>
      </div>

      {/* Title + Prev/Next strip */}
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <Link href={`/anime/${animeId}`} prefetch={false} className="w-fit text-sm text-graphite hover:text-paper">
            {title}
          </Link>
          <h1 className="font-display text-2xl font-bold text-balance md:text-3xl">
            {`EP ${episode}`}
            {episodeTitle ? <span className="font-sans font-medium text-paper/85">{` · ${episodeTitle}`}</span> : null}
          </h1>
          {episodeBrief ? (
            <p className="max-w-3xl text-sm leading-relaxed text-graphite">{episodeBrief}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 gap-2">
          {partyBridge ? (
            <>
              <button
                type="button"
                disabled={!partyBridge.canControl || episode <= 1}
                onClick={() => partyBridge.onUserEpisodeAdvance(episode - 1)}
                aria-label="Previous episode"
                className="press flex h-11 items-center gap-1 rounded-md border border-rule px-4 text-sm font-medium text-paper disabled:opacity-40"
              >
                <ChevronLeft className="size-4" aria-hidden />
                Prev
              </button>
              <button
                type="button"
                disabled={!partyBridge.canControl || Boolean(totalEpisodes && episode >= totalEpisodes)}
                onClick={() => partyBridge.onUserEpisodeAdvance(episode + 1)}
                aria-label="Next episode"
                className="press flex h-11 items-center gap-1 rounded-md bg-blueline px-4 text-sm font-medium text-[var(--on-blueline)] disabled:opacity-40"
              >
                Next
                <ChevronRight className="size-4" aria-hidden />
              </button>
            </>
          ) : (
            <>
              <EpisodeLink href={prevHref} label="Previous">
                <ChevronLeft className="size-4" aria-hidden />
                Prev
              </EpisodeLink>
              <EpisodeLink href={nextHref} label="Next" primary>
                Next
                <ChevronRight className="size-4" aria-hidden />
              </EpisodeLink>
            </>
          )}
        </div>
      </div>

      {/* Report issue dialog */}
      <AnimatePresence>
        {reportOpen ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setReportOpen(false)}
            className="fixed inset-0 z-[70] flex items-center justify-center bg-ink-0/80 p-4"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Report playback issue"
              onClick={(e) => e.stopPropagation()}
              className="acetate flex w-full max-w-md flex-col gap-4 rounded-xl border border-rule p-5"
            >
              <div className="flex items-center justify-between">
                <p className="font-display text-lg font-bold text-paper">Report issue</p>
                <button type="button" aria-label="Close" onClick={() => setReportOpen(false)} className="press flex size-10 items-center justify-center text-graphite">
                  <X className="size-5" aria-hidden />
                </button>
              </div>
              {reportSent ? (
                <p className="text-sm text-paper">Report logged for {`${title} EP ${episode}`}.</p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    setReportSent(true)
                    setTimeout(() => {
                      setReportOpen(false)
                      setReportSent(false)
                      setReportNote('')
                    }, 1200)
                  }}
                  className="flex flex-col gap-3"
                >
                  <textarea
                    rows={3}
                    value={reportNote}
                    onChange={(e) => setReportNote(e.target.value)}
                    placeholder="Broken audio, wrong subtitles, or buffering..."
                    className="rounded-md border border-rule bg-ink-0 p-3 text-base text-paper placeholder:text-graphite focus:border-blueline focus:outline-none"
                  />
                  <button type="submit" className="press h-11 rounded-md bg-blueline font-medium text-[var(--on-blueline)]">
                    Submit report
                  </button>
                </form>
              )}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}

function ControlButton({
  label,
  children,
  onClick,
  className,
}: {
  label: string
  children: React.ReactNode
  onClick?: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn('press flex size-11 items-center justify-center rounded-md text-[#ECE8DF] hover:bg-[#ECE8DF]/10', className)}
    >
      {children}
    </button>
  )
}

function EpisodeLink({
  href,
  label,
  primary,
  children,
}: {
  href: string | null
  label: string
  primary?: boolean
  children: React.ReactNode
}) {
  const cls = cn(
    'press flex h-11 items-center gap-1 rounded-md px-4 text-sm font-medium',
    primary ? 'bg-blueline text-[var(--on-blueline)]' : 'border border-rule text-paper'
  )
  if (!href)
    return (
      <span aria-disabled className={cn(cls, 'opacity-40')}>
        {children}
      </span>
    )
  return (
    <Link href={href} prefetch={false} aria-label={`${label} episode`} className={cls}>
      {children}
    </Link>
  )
}
