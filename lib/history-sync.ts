export type WatchCategory = 'sub' | 'dub'

export interface RawCloudHistoryRecord {
  animeId?: number | string
  anilistId?: number | string
  malId?: number | string
  animeSlug?: string
  id?: string
  animeTitle?: string
  title?: string
  episodeId?: number | string
  episodeNum?: number | string
  episode?: number | string
  category?: string
  progress?: number | string
  watchTime?: number | string
  timestamp?: number | string
  duration?: number | string
  totalEpisodes?: number | string
  lastWatched?: { toDate?: () => Date; seconds?: number; _seconds?: number } | string | number | Date | null
}

export interface CanonicalHistoryRecord {
  animeId: number
  anilistId: number
  malId: number
  animeSlug: string
  animeTitle: string
  episodeId: number
  progress: number
  watchTime: number
  duration: number
  totalEpisodes: number
  category: WatchCategory
  lastWatchedMs: number
  completed: boolean
}

export interface LocalHistorySnapshot {
  key: string
  animeId: number
  episode: number
  title: string
  episodeTitle: string | null
  thumbnail: string | null
  watchedAt: number
  progress?: number
  watchTime?: number
  duration?: number
  totalEpisodes?: number
  category?: WatchCategory
  anilistId?: number
  malId?: number
}

export interface LocalProgressSnapshot {
  animeId: number
  episode: number
  title: string
  episodeTitle: string | null
  thumbnail: string | null
  cover: string | null
  banner?: string | null
  color: string | null
  currentTime: number
  duration: number
  totalEpisodes?: number | null
  category?: WatchCategory
  malId?: number | null
  updatedAt: number
}

export function normalizeTitleKey(title: unknown): string {
  return String(title ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .trim()
}

export function isPlaceholderTitle(title: unknown): boolean {
  const clean = String(title ?? '').trim()
  return !clean || /^Anime #\d+$/i.test(clean) || /^Untitled$/i.test(clean)
}

export function parseEpochMs(val: RawCloudHistoryRecord['lastWatched'], fallback?: number): number {
  if (val instanceof Date) {
    const ms = val.getTime()
    return Number.isFinite(ms) && ms > 0 ? ms : (fallback ?? 0)
  }
  if (val && typeof val === 'object') {
    if (typeof val.toDate === 'function') {
      const ms = val.toDate().getTime()
      if (Number.isFinite(ms) && ms > 0) return ms
    }
    const sec = Number(val.seconds ?? val._seconds)
    if (Number.isFinite(sec) && sec > 0) return Math.round(sec * 1000)
  }
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return val > 1e11 ? Math.round(val) : Math.round(val * 1000)
  }
  if (typeof val === 'string' && val.trim()) {
    const num = Number(val)
    if (Number.isFinite(num) && num > 0) {
      return num > 1e11 ? Math.round(num) : Math.round(num * 1000)
    }
    const parsed = Date.parse(val)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return fallback ?? 0
}

export function extractRecordIds(record: {
  animeId?: number | string
  anilistId?: number | string
  malId?: number | string
  animeSlug?: string
  id?: string
}): { rawSlug: string; anilistId: number; malId: number; numericId: number } {
  const rawSlug = String(record.animeSlug || record.id || '').trim()
  const anilistMatch = rawSlug.match(/^anilist::(\d+)$/i)
  const malMatch = rawSlug.match(/^mal::(\d+)$/i)
  const plainSlugNum = /^\d+$/.test(rawSlug) ? parseInt(rawSlug, 10) : 0
  const numericId = Math.max(0, parseInt(String(record.animeId ?? ''), 10) || 0)

  let anilistId = Math.max(0, parseInt(String(record.anilistId ?? ''), 10) || 0)
  let malId = Math.max(0, parseInt(String(record.malId ?? ''), 10) || 0)

  if (!anilistId && anilistMatch) anilistId = parseInt(anilistMatch[1], 10) || 0
  if (!malId && malMatch) malId = parseInt(malMatch[1], 10) || 0

  if (anilistMatch) {
    // When animeSlug is anilist::<id>, a differing numeric animeId from legacy /api/cli/sync-watch is a MAL ID
    if (!malId && numericId > 0 && numericId !== anilistId) {
      malId = numericId
    }
  } else if (malMatch) {
    if (!malId && numericId > 0) {
      malId = numericId
    }
  } else {
    // No prefixed slug: if plainSlugNum exists, treat as AniList ID; otherwise legacy animeId-only records are ambiguous
    if (!anilistId && plainSlugNum > 0) {
      anilistId = plainSlugNum
    } else if (!anilistId && !malId && numericId > 0) {
      malId = numericId
    }
  }

  return { rawSlug, anilistId, malId, numericId }
}

export function buildMatchKeys(entry: {
  animeSlug?: string
  anilistId?: number
  malId?: number
  animeId?: number
  animeTitle?: string
}): string[] {
  const keys: string[] = []
  const slug = String(entry.animeSlug || '').trim().toLowerCase()
  if (slug) keys.push(`slug:${slug}`)
  const anilistId = Number(entry.anilistId) || 0
  const malId = Number(entry.malId) || 0
  if (anilistId > 0) {
    keys.push(`anilist:${anilistId}`)
  }
  if (malId > 0) {
    keys.push(`mal:${malId}`)
  }
  // If neither explicit ID exists, match numeric animeId carefully
  const numericId = Number(entry.animeId) || 0
  if (numericId > 0 && anilistId === 0 && malId === 0) {
    keys.push(`num:${numericId}`)
  }
  const titleKey = normalizeTitleKey(entry.animeTitle)
  if (titleKey.length >= 4) {
    keys.push(`title:${titleKey}`)
  }
  return [...new Set(keys)]
}

/**
 * Decode any Firestore `users/{uid}.history[]` record written by:
 * - nyanimev2 website (animeId = anilistId, timestamp = watchTime sec, lastWatched = Timestamp/Date)
 * - ny-cli Firestore REST fallback (watchTime, duration, totalEpisodes, category, ISO/Timestamp lastWatched)
 * - legacy /api/cli/sync-watch (animeId = malId, animeSlug = anilist::id)
 */
export function normalizeFirestoreHistoryItem(raw: RawCloudHistoryRecord | null | undefined): CanonicalHistoryRecord | null {
  if (!raw || typeof raw !== 'object') return null

  const { rawSlug, anilistId, malId, numericId } = extractRecordIds(raw)
  const rawTitle =
    (typeof raw.animeTitle === 'string' && raw.animeTitle.trim()) ||
    (typeof raw.title === 'string' && raw.title.trim()) ||
    ''

  if (!anilistId && !malId && !numericId && !rawSlug) return null

  const animeSlug =
    anilistId > 0
      ? `anilist::${anilistId}`
      : malId > 0
        ? `mal::${malId}`
        : rawSlug || `mal::${numericId}`

  const animeId = anilistId || malId || numericId
  const episodeId = Math.max(1, parseInt(String(raw.episodeNum ?? raw.episodeId ?? raw.episode ?? '1'), 10) || 1)
  const category: WatchCategory = raw.category === 'dub' ? 'dub' : 'sub'

  const rawTsNum = Number(raw.timestamp)
  const lastWatchedMs =
    parseEpochMs(raw.lastWatched) ||
    (Number.isFinite(rawTsNum) && rawTsNum >= 1e11 ? Math.round(rawTsNum) : 0) ||
    Date.now()

  let watchTime = Math.max(0, Math.floor(Number(raw.watchTime) || 0))
  if (!watchTime && Number.isFinite(rawTsNum) && rawTsNum > 0 && rawTsNum < 1e9) {
    watchTime = Math.floor(rawTsNum)
  }

  const duration = Math.max(0, Math.floor(Number(raw.duration) || 0))
  const totalEpisodes = Math.max(0, Math.floor(Number(raw.totalEpisodes) || 0))

  let progress = Math.max(0, Math.min(100, Math.round(Number(raw.progress) || 0)))
  if (duration > 0 && watchTime > 0) {
    progress = Math.min(100, Math.round((watchTime / duration) * 100))
  } else if (!watchTime && progress > 0 && duration > 0) {
    watchTime = Math.floor((progress / 100) * duration)
  }

  const completed = progress >= 95

  return {
    animeId,
    anilistId,
    malId,
    animeSlug,
    animeTitle: rawTitle || (animeId > 0 ? `Anime #${animeId}` : 'Untitled'),
    episodeId,
    progress,
    watchTime,
    duration,
    totalEpisodes,
    category,
    lastWatchedMs,
    completed,
  }
}

export function isRecordNewerOrFurther(
  candidate: Pick<CanonicalHistoryRecord, 'lastWatchedMs' | 'episodeId' | 'watchTime' | 'progress'>,
  current: Pick<CanonicalHistoryRecord, 'lastWatchedMs' | 'episodeId' | 'watchTime' | 'progress'>,
): boolean {
  const cTs = Number(candidate.lastWatchedMs) || 0
  const curTs = Number(current.lastWatchedMs) || 0
  if (Math.abs(cTs - curTs) > 2000) {
    return cTs > curTs
  }
  const cEp = Number(candidate.episodeId) || 1
  const curEp = Number(current.episodeId) || 1
  if (cEp !== curEp) return cEp > curEp
  const cWt = Number(candidate.watchTime) || 0
  const curWt = Number(current.watchTime) || 0
  if (cWt !== curWt) return cWt > curWt
  const cPct = Number(candidate.progress) || 0
  const curPct = Number(current.progress) || 0
  if (cPct !== curPct) return cPct > curPct
  return cTs > curTs
}

function mergeRecords(winner: CanonicalHistoryRecord, fallback: CanonicalHistoryRecord): CanonicalHistoryRecord {
  const anilistId = winner.anilistId || fallback.anilistId || 0
  const malId = winner.malId || fallback.malId || 0
  const animeId = anilistId || malId || winner.animeId || fallback.animeId || 0
  const animeSlug = anilistId > 0 ? `anilist::${anilistId}` : winner.animeSlug || fallback.animeSlug
  const winnerTitleGeneric = isPlaceholderTitle(winner.animeTitle)
  const fallbackTitleGeneric = isPlaceholderTitle(fallback.animeTitle)
  const animeTitle = !winnerTitleGeneric
    ? winner.animeTitle
    : !fallbackTitleGeneric
      ? fallback.animeTitle
      : winner.animeTitle || fallback.animeTitle

  const duration = winner.duration || fallback.duration || 0
  const watchTime =
    winner.episodeId === fallback.episodeId
      ? Math.max(winner.watchTime, fallback.watchTime)
      : winner.watchTime
  const progress =
    duration > 0 && watchTime > 0
      ? Math.min(100, Math.round((watchTime / duration) * 100))
      : winner.progress || fallback.progress || 0

  return {
    animeId,
    anilistId,
    malId,
    animeSlug,
    animeTitle,
    episodeId: winner.episodeId || fallback.episodeId || 1,
    progress,
    watchTime,
    duration,
    totalEpisodes: Math.max(winner.totalEpisodes || 0, fallback.totalEpisodes || 0),
    category: winner.category || fallback.category || 'sub',
    lastWatchedMs: Math.max(winner.lastWatchedMs || 0, fallback.lastWatchedMs || 0) || Date.now(),
    completed: winner.completed || progress >= 95,
  }
}

export function reconcileHistoryRecords(
  localRecords: CanonicalHistoryRecord[],
  cloudRecords: CanonicalHistoryRecord[],
): {
  merged: CanonicalHistoryRecord[]
  pulledCount: number
  toPush: CanonicalHistoryRecord[]
} {
  const entries: CanonicalHistoryRecord[] = []
  const keyToIdx = new Map<string, number>()

  const registerKeys = (entry: CanonicalHistoryRecord, idx: number) => {
    for (const key of buildMatchKeys(entry)) {
      if (!keyToIdx.has(key)) keyToIdx.set(key, idx)
    }
  }

  const findIdx = (entry: CanonicalHistoryRecord): number => {
    for (const key of buildMatchKeys(entry)) {
      const idx = keyToIdx.get(key)
      if (idx !== undefined) return idx
    }
    return -1
  }

  for (const local of localRecords) {
    if (!local) continue
    const idx = findIdx(local)
    if (idx < 0) {
      const nextIdx = entries.length
      entries.push({ ...local })
      registerKeys(local, nextIdx)
    } else {
      const existing = entries[idx]
      const updated = isRecordNewerOrFurther(local, existing)
        ? mergeRecords(local, existing)
        : mergeRecords(existing, local)
      entries[idx] = updated
      registerKeys(updated, idx)
    }
  }

  let pulledCount = 0
  const cloudByIdx = new Map<number, CanonicalHistoryRecord>()

  for (const cloud of cloudRecords) {
    if (!cloud) continue
    const idx = findIdx(cloud)
    if (idx < 0) {
      const nextIdx = entries.length
      entries.push({ ...cloud })
      registerKeys(cloud, nextIdx)
      cloudByIdx.set(nextIdx, cloud)
      pulledCount++
    } else {
      const local = entries[idx]
      const prevCloud = cloudByIdx.get(idx)
      if (!prevCloud || isRecordNewerOrFurther(cloud, prevCloud)) {
        cloudByIdx.set(idx, cloud)
      }
      if (isRecordNewerOrFurther(cloud, local)) {
        const updated = mergeRecords(cloud, local)
        entries[idx] = updated
        registerKeys(updated, idx)
        pulledCount++
      } else {
        const updated = mergeRecords(local, cloud)
        entries[idx] = updated
        registerKeys(updated, idx)
      }
    }
  }

  const toPush: CanonicalHistoryRecord[] = []
  entries.forEach((entry, idx) => {
    const cloudMatch = cloudByIdx.get(idx)
    if (!cloudMatch || isRecordNewerOrFurther(entry, cloudMatch)) {
      toPush.push(entry)
    }
  })

  entries.sort((a, b) => b.lastWatchedMs - a.lastWatchedMs)
  toPush.sort((a, b) => b.lastWatchedMs - a.lastWatchedMs)

  return { merged: entries, pulledCount, toPush }
}

/**
 * Build the canonical Firestore `users/{uid}.history[]` object shared by
 * nyanimev2 website, /api/cli/sync-watch, and ny-cli REST fallback.
 */
export function buildCanonicalHistoryItem(input: {
  animeId: number
  anilistId?: number
  malId?: number
  animeSlug?: string
  animeTitle: string
  episodeId: number
  progress?: number
  watchTime?: number
  duration?: number
  totalEpisodes?: number
  category?: WatchCategory
  lastWatched?: Date
}): {
  animeId: number
  anilistId?: number
  malId?: number
  animeSlug: string
  animeTitle: string
  episodeId: number
  progress: number
  timestamp: number
  watchTime: number
  duration: number
  totalEpisodes: number
  category: WatchCategory
  lastWatched: Date
} {
  const anilistId = Math.max(0, Math.floor(Number(input.anilistId) || 0))
  const malId = Math.max(0, Math.floor(Number(input.malId) || 0))
  const fallbackId = Math.max(0, Math.floor(Number(input.animeId) || 0))
  const canonicalId = anilistId || malId || fallbackId
  const animeSlug =
    anilistId > 0
      ? `anilist::${anilistId}`
      : input.animeSlug?.trim() || (malId > 0 ? `mal::${malId}` : canonicalId > 0 ? `anilist::${canonicalId}` : '')

  const watchTime = Math.max(0, Math.floor(Number(input.watchTime) || 0))
  const duration = Math.max(0, Math.floor(Number(input.duration) || 0))
  const totalEpisodes = Math.max(0, Math.floor(Number(input.totalEpisodes) || 0))
  const progress =
    duration > 0 && watchTime > 0
      ? Math.min(100, Math.round((watchTime / duration) * 100))
      : Math.max(0, Math.min(100, Math.round(Number(input.progress) || 0)))

  return {
    animeId: canonicalId,
    ...(anilistId > 0 ? { anilistId } : {}),
    ...(malId > 0 ? { malId } : {}),
    animeSlug,
    animeTitle: input.animeTitle.trim(),
    episodeId: Math.max(1, Math.floor(Number(input.episodeId) || 1)),
    progress,
    timestamp: watchTime,
    watchTime,
    duration,
    totalEpisodes,
    category: input.category === 'dub' ? 'dub' : 'sub',
    lastWatched: input.lastWatched ?? new Date(),
  }
}

/**
 * Determine the next library status & rewatch metadata when a user watches an episode.
 * - Missing entry -> 'watching'
 * - 'plan' -> 'watching'
 * - 'completed' -> 'watching' with rewatched: true and incremented rewatchCount
 * - 'watching' -> stays 'watching' (preserving any rewatched flag)
 */
export function resolveWatchedLibraryTransition(existing?: {
  status: 'watching' | 'plan' | 'completed'
  rewatched?: boolean
  rewatchCount?: number
}): {
  status: 'watching' | 'plan' | 'completed'
  rewatched: boolean
  rewatchCount: number
} {
  if (!existing) {
    return { status: 'watching', rewatched: false, rewatchCount: 0 }
  }
  if (existing.status === 'completed') {
    return {
      status: 'watching',
      rewatched: true,
      rewatchCount: (existing.rewatchCount ?? 0) + 1,
    }
  }
  if (existing.status === 'plan') {
    return {
      status: 'watching',
      rewatched: Boolean(existing.rewatched),
      rewatchCount: existing.rewatchCount ?? 0,
    }
  }
  return {
    status: existing.status,
    rewatched: Boolean(existing.rewatched),
    rewatchCount: existing.rewatchCount ?? 0,
  }
}

export function historyRecordMatchesTarget(
  item: RawCloudHistoryRecord,
  target: { animeId: number; anilistId?: number; malId?: number; animeSlug?: string; animeTitle?: string },
): boolean {
  const itemIds = extractRecordIds(item)
  const targetSlug = String(target.animeSlug || '').trim().toLowerCase()
  if (targetSlug && itemIds.rawSlug.toLowerCase() === targetSlug) return true

  const targetAnilist = Number(target.anilistId) || 0
  const targetMal = Number(target.malId) || 0
  const targetNumeric = Number(target.animeId) || 0

  if (targetAnilist > 0) {
    if (itemIds.anilistId === targetAnilist) return true
    if (itemIds.rawSlug.toLowerCase() === `anilist::${targetAnilist}`) return true
    if (itemIds.numericId === targetAnilist && !itemIds.rawSlug.toLowerCase().startsWith('mal::')) return true
  }
  if (targetMal > 0) {
    if (itemIds.malId === targetMal) return true
    if (itemIds.rawSlug.toLowerCase() === `mal::${targetMal}`) return true
    if (itemIds.numericId === targetMal && !itemIds.rawSlug.toLowerCase().startsWith('anilist::')) return true
  }
  if (targetNumeric > 0 && targetAnilist === 0 && targetMal === 0) {
    if (itemIds.numericId === targetNumeric || itemIds.anilistId === targetNumeric || itemIds.malId === targetNumeric) {
      return true
    }
  }

  const titleKey = normalizeTitleKey(target.animeTitle)
  if (titleKey.length >= 4 && normalizeTitleKey(item.animeTitle || item.title) === titleKey) {
    return true
  }

  return false
}

export function localSnapshotsToCanonical(
  progress: Record<number, LocalProgressSnapshot>,
  history: LocalHistorySnapshot[],
): CanonicalHistoryRecord[] {
  const byAnime = new Map<number, CanonicalHistoryRecord>()

  for (const h of history) {
    const anilistId = h.anilistId || h.animeId
    const rec: CanonicalHistoryRecord = {
      animeId: anilistId,
      anilistId,
      malId: h.malId || 0,
      animeSlug: `anilist::${anilistId}`,
      animeTitle: h.title,
      episodeId: h.episode,
      progress: h.progress ?? 0,
      watchTime: h.watchTime ?? 0,
      duration: h.duration ?? 0,
      totalEpisodes: h.totalEpisodes ?? 0,
      category: h.category === 'dub' ? 'dub' : 'sub',
      lastWatchedMs: h.watchedAt,
      completed: (h.progress ?? 0) >= 95,
    }
    const prev = byAnime.get(anilistId)
    if (!prev || isRecordNewerOrFurther(rec, prev)) {
      byAnime.set(anilistId, rec)
    }
  }

  for (const p of Object.values(progress)) {
    const duration = Math.max(0, Math.floor(p.duration || 0))
    const watchTime = Math.max(0, Math.floor(p.currentTime || 0))
    const pct = duration > 0 ? Math.min(100, Math.round((watchTime / duration) * 100)) : 0
    const rec: CanonicalHistoryRecord = {
      animeId: p.animeId,
      anilistId: p.animeId,
      malId: p.malId || 0,
      animeSlug: `anilist::${p.animeId}`,
      animeTitle: p.title,
      episodeId: p.episode,
      progress: pct,
      watchTime,
      duration,
      totalEpisodes: Math.max(0, Math.floor(p.totalEpisodes || 0)),
      category: p.category === 'dub' ? 'dub' : 'sub',
      lastWatchedMs: p.updatedAt,
      completed: pct >= 95,
    }
    const prev = byAnime.get(p.animeId)
    if (!prev || isRecordNewerOrFurther(rec, prev)) {
      byAnime.set(p.animeId, rec)
    }
  }

  return [...byAnime.values()]
}

export type HistoryTombstone = {
  animeId: number
  anilistId?: number
  malId?: number
  animeSlug: string
  animeTitle?: string
  deletedAt: number
}

const TOMBSTONE_MAX = 100
const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000

export function pruneTombstones(raw: unknown, now = Date.now()): HistoryTombstone[] {
  if (!Array.isArray(raw)) return []
  const cutoff = now - TOMBSTONE_TTL_MS
  return raw
    .filter((t): t is HistoryTombstone => {
      if (!t || typeof t !== 'object') return false
      const item = t as Partial<HistoryTombstone>
      return typeof item.deletedAt === 'number' && Number.isFinite(item.deletedAt) && item.deletedAt >= cutoff
    })
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, TOMBSTONE_MAX)
}

export function upsertTombstone(
  existing: unknown,
  target: { animeId: number; anilistId?: number; malId?: number; animeSlug?: string; animeTitle?: string },
  deletedAt = Date.now(),
): HistoryTombstone[] {
  const list = pruneTombstones(existing, deletedAt).filter(
    (t) => !historyRecordMatchesTarget(t as unknown as RawCloudHistoryRecord, target),
  )
  const anilistId = target.anilistId || (target.animeId > 0 ? target.animeId : 0)
  const entry: HistoryTombstone = {
    animeId: target.animeId || anilistId || target.malId || 0,
    ...(anilistId > 0 ? { anilistId } : {}),
    ...(target.malId && target.malId > 0 ? { malId: target.malId } : {}),
    animeSlug: target.animeSlug || (anilistId > 0 ? `anilist::${anilistId}` : `mal::${target.malId || 0}`),
    ...(target.animeTitle && !isPlaceholderTitle(target.animeTitle) ? { animeTitle: target.animeTitle } : {}),
    deletedAt,
  }
  return [entry, ...list].slice(0, TOMBSTONE_MAX)
}

export function isEntryTombstoned(
  entry: RawCloudHistoryRecord & { lastWatchedMs?: number; timestamp?: unknown; watchedAt?: number; updatedAt?: number },
  tombstones: HistoryTombstone[],
  historyClearedAt = 0,
): boolean {
  const entryMs =
    Number(entry.lastWatchedMs) ||
    Number(entry.watchedAt) ||
    Number(entry.updatedAt) ||
    (typeof entry.timestamp === 'number' && entry.timestamp >= 1e11 ? entry.timestamp : 0)
  if (historyClearedAt > 0 && entryMs > 0 && entryMs <= historyClearedAt) return true
  for (const t of tombstones) {
    if (historyRecordMatchesTarget(entry, t)) {
      if (!entryMs || entryMs <= t.deletedAt) return true
    }
  }
  return false
}
