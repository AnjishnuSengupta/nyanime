'use client'

import { useEffect } from 'react'
import { getFirebaseClient, isFirebaseConfigured } from '@/lib/firebase'
import {
  getUserDocument,
  subscribeUserDocument,
  syncHistoryBatchToFirebase,
  type FirestoreUserProfile,
} from '@/lib/firebase-auth'
import {
  isEntryTombstoned,
  isPlaceholderTitle,
  localSnapshotsToCanonical,
  normalizeFirestoreHistoryItem,
  reconcileHistoryRecords,
  resolveWatchedLibraryTransition,
  type CanonicalHistoryRecord,
  type RawCloudHistoryRecord,
} from '@/lib/history-sync'
import {
  getUserSnapshot,
  setSyncStatus,
  userActions,
  type HistoryEntry,
  type SavedAnime,
  type WatchProgress,
} from '@/lib/user-store'

interface AniListMetaNode {
  id: number
  idMal: number | null
  title: { romaji: string | null; english: string | null; native: string | null }
  coverImage: { extraLarge: string | null; large: string | null; color: string | null }
  bannerImage: string | null
  format: string | null
  seasonYear: number | null
  averageScore: number | null
  episodes: number | null
  duration: number | null
  nextAiringEpisode: { episode: number; airingAt: number } | null
}

const FAILED_META_TTL_MS = 5 * 60 * 1000
const metaCacheByAnilist = new Map<number, AniListMetaNode>()
const metaCacheByMal = new Map<number, AniListMetaNode>()
const failedAnilistUntil = new Map<number, number>()
const failedMalUntil = new Map<number, number>()

let activeUid: string | null = null
const initialPushDoneForUid = new Set<string>()
let syncInFlight: Promise<boolean> | null = null

const ANILIST_META_FIELDS = `
  id
  idMal
  title { romaji english native }
  coverImage { extraLarge large color }
  bannerImage
  format
  seasonYear
  averageScore
  episodes
  duration
  nextAiringEpisode { episode airingAt }
`

async function resolveMetadataBatch(anilistIds: number[], malIds: number[]): Promise<void> {
  const now = Date.now()
  const missingAnilist = [
    ...new Set(
      anilistIds.filter(
        (id) => id > 0 && !metaCacheByAnilist.has(id) && (failedAnilistUntil.get(id) ?? 0) < now,
      ),
    ),
  ].slice(0, 50)
  const missingMal = [
    ...new Set(
      malIds.filter((id) => id > 0 && !metaCacheByMal.has(id) && (failedMalUntil.get(id) ?? 0) < now),
    ),
  ].slice(0, 50)
  if (!missingAnilist.length && !missingMal.length) return

  const parts: string[] = []
  const varDefs: string[] = []
  const variables: Record<string, unknown> = {}

  if (missingAnilist.length) {
    varDefs.push('$aIds: [Int]')
    variables.aIds = missingAnilist
    parts.push(`byId: Page(perPage: 50) { media(id_in: $aIds, type: ANIME) { ${ANILIST_META_FIELDS} } }`)
  }
  if (missingMal.length) {
    varDefs.push('$mIds: [Int]')
    variables.mIds = missingMal
    parts.push(`byMal: Page(perPage: 50) { media(idMal_in: $mIds, type: ANIME) { ${ANILIST_META_FIELDS} } }`)
  }

  const query = `query (${varDefs.join(', ')}) { ${parts.join('\n')} }`
  try {
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 7000)
    const res = await fetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
      signal: controller.signal,
    })
    window.clearTimeout(timer)
    if (!res.ok) return
    const json = (await res.json().catch(() => null)) as {
      data?: {
        byId?: { media?: AniListMetaNode[] }
        byMal?: { media?: AniListMetaNode[] }
      }
    } | null
    const idNodes = json?.data?.byId?.media ?? []
    const malNodes = json?.data?.byMal?.media ?? []
    for (const node of [...idNodes, ...malNodes]) {
      if (node?.id) {
        metaCacheByAnilist.set(node.id, node)
        failedAnilistUntil.delete(node.id)
      }
      if (node?.idMal) {
        metaCacheByMal.set(node.idMal, node)
        failedMalUntil.delete(node.idMal)
      }
    }
    const retryAfter = Date.now() + FAILED_META_TTL_MS
    for (const id of missingAnilist) {
      if (!metaCacheByAnilist.has(id)) failedAnilistUntil.set(id, retryAfter)
    }
    for (const id of missingMal) {
      if (!metaCacheByMal.has(id)) failedMalUntil.set(id, retryAfter)
    }
  } catch {
    // Non-fatal: do not cache transient network failures permanently
  }
}

function getMetaForRecord(rec: CanonicalHistoryRecord): AniListMetaNode | undefined {
  if (rec.anilistId > 0) {
    const byId = metaCacheByAnilist.get(rec.anilistId)
    if (byId) return byId
  }
  if (rec.malId > 0) {
    const byMal = metaCacheByMal.get(rec.malId)
    if (byMal) return byMal
  }
  if (rec.animeId > 0) {
    const byId = metaCacheByAnilist.get(rec.animeId)
    if (byId) return byId
    const byMal = metaCacheByMal.get(rec.animeId)
    if (byMal) return byMal
  }
  return undefined
}

function pickBestTitle(meta: AniListMetaNode | undefined, ...candidates: Array<string | undefined | null>): string {
  const metaTitle = meta?.title.english || meta?.title.romaji || meta?.title.native || ''
  if (!isPlaceholderTitle(metaTitle)) return metaTitle
  for (const c of candidates) {
    if (c && !isPlaceholderTitle(c)) return c.trim()
  }
  for (const c of candidates) {
    if (c && c.trim()) return c.trim()
  }
  return ''
}

function metaToTitle(meta: AniListMetaNode | undefined, fallback: string): string {
  return pickBestTitle(meta, fallback) || fallback
}

function metaToSaved(
  id: number,
  meta: AniListMetaNode | undefined,
  fallbackTitle: string,
  prev: SavedAnime | undefined,
  status: 'watching' | 'plan' | 'completed',
  updatedAt: number,
): SavedAnime {
  return {
    id,
    title: metaToTitle(meta, prev?.title || fallbackTitle || `Anime #${id}`),
    native: meta?.title.native ?? prev?.native ?? null,
    cover: meta?.coverImage.extraLarge ?? meta?.coverImage.large ?? prev?.cover ?? null,
    banner: meta?.bannerImage ?? prev?.banner ?? null,
    color: meta?.coverImage.color ?? prev?.color ?? null,
    format: meta?.format ?? prev?.format ?? null,
    seasonYear: meta?.seasonYear ?? prev?.seasonYear ?? null,
    averageScore: meta?.averageScore ?? prev?.averageScore ?? null,
    episodes: meta?.episodes ?? prev?.episodes ?? null,
    nextAiringEpisode: meta?.nextAiringEpisode ?? prev?.nextAiringEpisode ?? null,
    status,
    rewatched: prev?.rewatched ?? false,
    rewatchCount: prev?.rewatchCount ?? 0,
    favorite: prev?.favorite ?? false,
    favoriteOrder: prev?.favoriteOrder ?? updatedAt,
    watchedEpisodes: prev?.watchedEpisodes ?? [],
    updatedAt,
  }
}

async function applyFirestoreProfile(uid: string, profile: FirestoreUserProfile, allowPushUp: boolean) {
  const normalizedCloudRaw = profile.history
    .map((item) => normalizeFirestoreHistoryItem(item))
    .filter((item): item is CanonicalHistoryRecord => Boolean(item))

  const watchlistIds = profile.watchlist
    .map((w) => Number(w?.animeId))
    .filter((n) => Number.isInteger(n) && n > 0)
  const favoriteIds = profile.favorites
    .map((f) => Number(f?.animeId))
    .filter((n) => Number.isInteger(n) && n > 0)

  // First pass metadata fetch: for ambiguous IDs (no anilist:: or mal:: prefix), query BOTH spaces
  const anilistIdsToFetch = [
    ...watchlistIds,
    ...favoriteIds,
    ...normalizedCloudRaw.filter((r) => r.anilistId > 0).map((r) => r.anilistId),
    ...normalizedCloudRaw.filter((r) => r.anilistId === 0 && r.malId > 0).map((r) => r.malId),
  ]
  const malIdsToFetch = normalizedCloudRaw
    .filter((r) => r.anilistId === 0 && r.malId > 0)
    .map((r) => r.malId)

  await resolveMetadataBatch(anilistIdsToFetch, malIdsToFetch)

  const healedTitlesToPush: CanonicalHistoryRecord[] = []

  // Upgrade any MAL-only or placeholder-title cloud records with resolved AniList metadata
  const cloudRecords: CanonicalHistoryRecord[] = normalizedCloudRaw.map((rec) => {
    const meta = getMetaForRecord(rec)
    if (!meta) return rec
    const anilistId = meta.id
    const malId = rec.malId || meta.idMal || 0
    const nextTitle = pickBestTitle(meta, rec.animeTitle)
    const upgraded: CanonicalHistoryRecord = {
      ...rec,
      animeId: anilistId,
      anilistId,
      malId,
      animeSlug: `anilist::${anilistId}`,
      animeTitle: nextTitle || rec.animeTitle,
      totalEpisodes: rec.totalEpisodes || meta.episodes || 0,
      duration: rec.duration || (meta.duration ? meta.duration * 60 : 0),
    }
    if (isPlaceholderTitle(rec.animeTitle) && !isPlaceholderTitle(upgraded.animeTitle)) {
      healedTitlesToPush.push(upgraded)
    }
    return upgraded
  })

  const snapshot = getUserSnapshot()
  const tombstones = profile.historyTombstones ?? []
  const historyClearedAt = profile.historyClearedAt ?? 0

  // Drop local progress/history entries deleted on another device (via tombstones or clear-all)
  const filteredLocalProgress: Record<number, WatchProgress> = {}
  for (const [k, p] of Object.entries(snapshot.progress)) {
    const rec: RawCloudHistoryRecord & { updatedAt: number } = {
      animeId: p.animeId,
      anilistId: p.animeId,
      malId: p.malId ?? undefined,
      animeSlug: `anilist::${p.animeId}`,
      animeTitle: p.title,
      updatedAt: p.updatedAt,
    }
    if (!isEntryTombstoned(rec, tombstones, historyClearedAt)) {
      filteredLocalProgress[Number(k)] = p
    }
  }
  const filteredLocalHistory = snapshot.history.filter((h) => {
    const rec: RawCloudHistoryRecord & { watchedAt: number } = {
      animeId: h.anilistId || h.animeId,
      anilistId: h.anilistId || h.animeId,
      malId: h.malId,
      animeSlug: `anilist::${h.anilistId || h.animeId}`,
      animeTitle: h.title,
      watchedAt: h.watchedAt,
    }
    return !isEntryTombstoned(rec, tombstones, historyClearedAt)
  })

  const localCanonical = localSnapshotsToCanonical(filteredLocalProgress, filteredLocalHistory)
  const { merged, toPush } = reconcileHistoryRecords(localCanonical, cloudRecords)

  const nextLibrary: Record<number, SavedAnime> = { ...snapshot.library }
  const nextProgress: Record<number, WatchProgress> = { ...filteredLocalProgress }
  const historyByKey = new Map<string, HistoryEntry>()

  for (const h of filteredLocalHistory) {
    historyByKey.set(h.key, h)
  }

  // Hydrate watchlist entries from Firestore
  for (const wId of watchlistIds) {
    const meta = metaCacheByAnilist.get(wId)
    const prev = nextLibrary[wId]
    if (!prev) {
      nextLibrary[wId] = metaToSaved(wId, meta, `Anime #${wId}`, undefined, 'plan', Date.now())
    } else if (meta && (!prev.cover || /^Anime #\d+$/.test(prev.title))) {
      nextLibrary[wId] = metaToSaved(wId, meta, prev.title, prev, prev.status, prev.updatedAt)
    }
  }

  // Hydrate favorite entries from Firestore
  for (const fId of favoriteIds) {
    const meta = metaCacheByAnilist.get(fId)
    const prev = nextLibrary[fId]
    const updated = metaToSaved(
      fId,
      meta,
      prev?.title || `Anime #${fId}`,
      prev,
      prev?.status ?? 'plan',
      prev?.updatedAt ?? Date.now(),
    )
    updated.favorite = true
    nextLibrary[fId] = updated
  }

  // Apply merged history -> progress, history, and library (Watching / Re-watched)
  for (const rec of merged) {
    const meta = getMetaForRecord(rec)
    const canonicalId = meta?.id || rec.anilistId || rec.animeId
    if (!canonicalId) continue

    const key = `${canonicalId}:${rec.episodeId}`
    const prevHist = historyByKey.get(key)
    const prevProg = nextProgress[canonicalId]
    const prevLibTitle = nextLibrary[canonicalId]?.title
    const title =
      pickBestTitle(meta, rec.animeTitle, prevProg?.title, prevHist?.title, prevLibTitle) ||
      `Anime #${canonicalId}`
    const cover = meta?.coverImage.extraLarge ?? meta?.coverImage.large ?? nextLibrary[canonicalId]?.cover ?? null
    const banner = meta?.bannerImage ?? nextLibrary[canonicalId]?.banner ?? null
    const color = meta?.coverImage.color ?? nextLibrary[canonicalId]?.color ?? null
    const thumb = banner ?? cover ?? nextProgress[canonicalId]?.thumbnail ?? null
    const durationSec =
      rec.duration > 0
        ? rec.duration
        : nextProgress[canonicalId]?.duration || (meta?.duration ? meta.duration * 60 : 24 * 60)
    const watchTimeSec =
      rec.watchTime > 0
        ? rec.watchTime
        : rec.progress > 0 && durationSec > 0
          ? Math.floor((rec.progress / 100) * durationSec)
          : 0
    const pct =
      rec.progress > 0
        ? rec.progress
        : durationSec > 0 && watchTimeSec > 0
          ? Math.min(100, Math.round((watchTimeSec / durationSec) * 100))
          : 0
    const isCompletedEp = rec.completed || pct >= 95

    // Update HistoryEntry
    if (!prevHist || rec.lastWatchedMs >= prevHist.watchedAt - 2000) {
      historyByKey.set(key, {
        key,
        animeId: canonicalId,
        episode: rec.episodeId,
        title: title || prevHist?.title || `Anime #${canonicalId}`,
        episodeTitle: prevHist?.episodeTitle ?? null,
        thumbnail: prevHist?.thumbnail ?? thumb,
        watchedAt: Math.max(rec.lastWatchedMs, prevHist?.watchedAt ?? 0),
        progress: pct,
        watchTime: watchTimeSec,
        duration: durationSec,
        totalEpisodes: rec.totalEpisodes || meta?.episodes || prevHist?.totalEpisodes,
        category: rec.category,
        anilistId: canonicalId,
        ...(rec.malId || meta?.idMal ? { malId: rec.malId || meta?.idMal || undefined } : {}),
      })
    }

    // Update WatchProgress (for Continue Watching & Watching tab)
    if (!isCompletedEp) {
      if (!prevProg || rec.lastWatchedMs >= prevProg.updatedAt - 2000) {
        nextProgress[canonicalId] = {
          animeId: canonicalId,
          episode: rec.episodeId,
          title,
          episodeTitle: prevProg?.episode === rec.episodeId ? prevProg.episodeTitle : null,
          thumbnail: prevProg?.thumbnail ?? thumb,
          cover,
          banner,
          color,
          currentTime: watchTimeSec,
          duration: durationSec,
          totalEpisodes: rec.totalEpisodes || meta?.episodes || prevProg?.totalEpisodes || null,
          category: rec.category,
          malId: rec.malId || meta?.idMal || prevProg?.malId || null,
          updatedAt: Math.max(rec.lastWatchedMs, prevProg?.updatedAt ?? 0),
        }
      }
    } else if (prevProg && prevProg.episode === rec.episodeId && rec.lastWatchedMs >= prevProg.updatedAt - 2000) {
      delete nextProgress[canonicalId]
    }

    // Ensure watched item exists in library (Watching / Re-watched)
    const prevSaved = nextLibrary[canonicalId]
    const shouldTransition =
      !prevSaved ||
      prevSaved.status === 'plan' ||
      (prevSaved.status === 'completed' && rec.lastWatchedMs > (prevSaved.updatedAt ?? 0) + 2000)
    const transition = shouldTransition ? resolveWatchedLibraryTransition(prevSaved) : null
    const nextStatus = transition?.status ?? prevSaved?.status ?? 'watching'
    const updatedSaved = metaToSaved(
      canonicalId,
      meta,
      title,
      prevSaved,
      nextStatus,
      Math.max(prevSaved?.updatedAt ?? 0, rec.lastWatchedMs),
    )
    if (transition) {
      updatedSaved.rewatched = transition.rewatched
      updatedSaved.rewatchCount = transition.rewatchCount
    }
    if (isCompletedEp) {
      const watched = new Set(updatedSaved.watchedEpisodes)
      watched.add(rec.episodeId)
      updatedSaved.watchedEpisodes = [...watched].sort((a, b) => a - b)
    }
    nextLibrary[canonicalId] = updatedSaved
  }

  const nextHistory = [...historyByKey.values()].sort((a, b) => b.watchedAt - a.watchedAt).slice(0, 100)

  userActions.applyCloudSync({
    library: nextLibrary,
    progress: nextProgress,
    history: nextHistory,
  })

  // One-time push of strictly-newer/local-only entries + self-healed real titles back up to Firestore
  const pushCandidates = [
    ...(allowPushUp && !initialPushDoneForUid.has(uid) ? toPush : []),
    ...healedTitlesToPush,
  ].filter((r) => !isPlaceholderTitle(r.animeTitle))
  const uniquePushMap = new Map<number, CanonicalHistoryRecord>()
  for (const r of pushCandidates) {
    const idKey = r.anilistId || r.animeId
    if (idKey > 0 && !uniquePushMap.has(idKey)) uniquePushMap.set(idKey, r)
  }
  const finalPushList = [...uniquePushMap.values()].slice(0, 25)
  if (finalPushList.length > 0) {
    if (allowPushUp) initialPushDoneForUid.add(uid)
    await syncHistoryBatchToFirebase(
      uid,
      finalPushList.map((r) => ({
        animeId: r.anilistId || r.animeId,
        anilistId: r.anilistId || undefined,
        malId: r.malId || undefined,
        episodeId: r.episodeId,
        progress: r.progress,
        timestamp: r.watchTime,
        watchTime: r.watchTime,
        duration: r.duration,
        totalEpisodes: r.totalEpisodes,
        category: r.category,
        animeTitle: r.animeTitle,
        lastWatched: new Date(r.lastWatchedMs),
      })),
    ).catch(() => {})
  }

  setSyncStatus({
    state: 'synced',
    lastSyncedAt: Date.now(),
    historyCount: nextHistory.length,
    error: null,
  })
}

export async function triggerCloudSyncNow(): Promise<boolean> {
  if (!isFirebaseConfigured) return false
  const uid = activeUid ?? getUserSnapshot().user.uid
  if (!uid) return false
  if (syncInFlight) return syncInFlight

  syncInFlight = (async () => {
    setSyncStatus({ state: 'syncing', error: null })
    try {
      const profile = await getUserDocument(uid)
      if (!profile) {
        setSyncStatus({ state: 'error', error: 'Cloud profile not found.' })
        return false
      }
      await applyFirestoreProfile(uid, profile, true)
      return true
    } catch (err) {
      setSyncStatus({
        state: 'error',
        error: err instanceof Error ? err.message : 'Sync failed',
      })
      return false
    } finally {
      syncInFlight = null
    }
  })()

  return syncInFlight
}

export function FirebaseSync() {
  useEffect(() => {
    if ('serviceWorker' in navigator && process.env.NODE_ENV === 'production') {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    }

    if (!isFirebaseConfigured) return

    let unsubAuth: (() => void) | undefined
    let unsubDoc: (() => void) | undefined
    let cancelled = false

    const stopDocListener = () => {
      if (unsubDoc) {
        unsubDoc()
        unsubDoc = undefined
      }
    }

    const onVisible = () => {
      if (document.visibilityState === 'visible' && activeUid) {
        void triggerCloudSyncNow()
      }
    }
    document.addEventListener('visibilitychange', onVisible)

    void (async () => {
      const [client, { onAuthStateChanged }] = await Promise.all([
        getFirebaseClient(),
        import('firebase/auth'),
      ])
      if (!client || cancelled) return

      unsubAuth = onAuthStateChanged(client.auth, async (fbUser) => {
        stopDocListener()
        if (!fbUser) {
          activeUid = null
          setSyncStatus({ state: 'idle', error: null })
          return
        }

        activeUid = fbUser.uid
        setSyncStatus({ state: 'syncing', error: null })

        // Fast initial hydration + profile info
        const initialProfile = await getUserDocument(fbUser.uid)
        if (cancelled || activeUid !== fbUser.uid) return

        const displayName =
          initialProfile?.username || fbUser.displayName || fbUser.email?.split('@')[0] || 'Animator'
        const email = initialProfile?.email || fbUser.email || ''
        userActions.signIn(
          displayName,
          email,
          fbUser.uid,
          initialProfile?.avatar ?? fbUser.photoURL ?? null,
          Boolean(fbUser.emailVerified),
        )

        if (initialProfile) {
          await applyFirestoreProfile(fbUser.uid, initialProfile, true)
        }

        // Subscribe to real-time updates (so ny-cli writes appear immediately on open tabs)
        try {
          const stop = await subscribeUserDocument(
            fbUser.uid,
            (liveProfile) => {
              if (cancelled || activeUid !== fbUser.uid) return
              void applyFirestoreProfile(fbUser.uid, liveProfile, false)
            },
            () => {
              // Keep last synced state on transient listener disconnect
            },
          )
          if (cancelled || activeUid !== fbUser.uid) {
            stop()
          } else {
            unsubDoc = stop
          }
        } catch {
          // Non-fatal: visibilitychange + manual Sync Now still work
        }
      })
    })()

    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', onVisible)
      stopDocListener()
      unsubAuth?.()
    }
  }, [])

  return null
}
