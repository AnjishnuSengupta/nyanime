import { NextRequest, NextResponse } from 'next/server'
import {
  ensureCliUserDoc,
  getAdminFirestore,
  resolveCliAnimeMetadata,
  resolveCliFirebaseUid,
} from '@/lib/firebase-admin'
import {
  buildCanonicalHistoryItem,
  historyRecordMatchesTarget,
  pruneTombstones,
  type RawCloudHistoryRecord,
} from '@/lib/history-sync'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function handleCliSyncWatch(req: NextRequest) {
  try {
    let firebaseUid: string | null = null
    try {
      firebaseUid = await resolveCliFirebaseUid(req)
    } catch {
      return NextResponse.json({ error: 'Invalid authentication token' }, { status: 401 })
    }

    if (!firebaseUid) {
      return NextResponse.json({ error: 'Missing or invalid authentication credentials' }, { status: 401 })
    }

    const ip = getClientIp(req)
    const rl = checkRateLimit(`cli-sync:${firebaseUid}:${ip}`, { max: 60, windowMs: 60 * 1000 })
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded. Please slow down.' },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } },
      )
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const animeSlug = body.animeSlug
    const animeTitle = body.animeTitle
    const episodeNum = body.episodeNum
    const providedMalId = body.malId
    const providedAnilistId = body.anilistId
    const category = body.category
    const watchTime = body.watchTime
    const duration = body.duration
    const totalEpisodes = body.totalEpisodes
    const providedProgress = body.progress

    if (
      typeof animeSlug !== 'string' ||
      typeof animeTitle !== 'string' ||
      !animeSlug.trim() ||
      !animeTitle.trim()
    ) {
      return NextResponse.json({ error: 'Missing required fields: animeSlug, animeTitle' }, { status: 400 })
    }
    if (animeSlug.length > 300 || animeTitle.length > 300) {
      return NextResponse.json({ error: 'Field length exceeds maximum allowed' }, { status: 400 })
    }

    const resolvedMeta = await resolveCliAnimeMetadata({
      animeSlug,
      animeTitle,
      providedMalId,
      providedAnilistId,
    })
    const db = getAdminFirestore()

    let userRef
    let userDoc
    try {
      ;({ userRef, userDoc } = await ensureCliUserDoc(db, firebaseUid))
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      if (msg === 'BLOCKED_EMAIL') {
        return NextResponse.json({ error: 'This account is not permitted.' }, { status: 403 })
      }
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const userData = userDoc.data() || {}
    let history = Array.isArray(userData.history) ? ([...userData.history] as RawCloudHistoryRecord[]) : []

    const parsedEp = parseInt(String(episodeNum ?? '1'), 10)
    const episodeId = Number.isSafeInteger(parsedEp) && parsedEp > 0 ? parsedEp : 1
    const newEntry = buildCanonicalHistoryItem({
      animeId: resolvedMeta.anilistId || resolvedMeta.malId || 0,
      anilistId: resolvedMeta.anilistId,
      malId: resolvedMeta.malId,
      animeSlug: resolvedMeta.animeSlug,
      animeTitle: resolvedMeta.animeTitle,
      episodeId,
      progress: Number(providedProgress) || 0,
      watchTime: Number(watchTime) || 0,
      duration: Number(duration) || 0,
      totalEpisodes: Number(totalEpisodes) || 0,
      category: category === 'dub' ? 'dub' : 'sub',
      lastWatched: new Date(),
    })

    const target = {
      animeId: newEntry.animeId,
      anilistId: newEntry.anilistId,
      malId: newEntry.malId,
      animeSlug: newEntry.animeSlug,
      animeTitle: newEntry.animeTitle,
    }
    const matching = history.filter((item) => historyRecordMatchesTarget(item, target))
    history = history.filter((item) => !historyRecordMatchesTarget(item, target))
    const mergedExisting = matching[0]
    if (mergedExisting) {
      history.unshift({
        ...mergedExisting,
        ...newEntry,
        ...(mergedExisting.malId && !newEntry.malId ? { malId: mergedExisting.malId } : {}),
        ...(mergedExisting.anilistId && !newEntry.anilistId ? { anilistId: mergedExisting.anilistId } : {}),
        ...(mergedExisting.totalEpisodes && !newEntry.totalEpisodes
          ? { totalEpisodes: mergedExisting.totalEpisodes }
          : {}),
      })
    } else {
      history.unshift(newEntry)
    }

    history = history.slice(0, 100)
    const entryMs = newEntry.lastWatched instanceof Date ? newEntry.lastWatched.getTime() : Date.now()
    const nextTombstones = pruneTombstones(userData.historyTombstones).filter(
      (t) => !(historyRecordMatchesTarget(t as unknown as RawCloudHistoryRecord, target) && entryMs > t.deletedAt),
    )
    await userRef.update({ history, historyTombstones: nextTombstones })

    return NextResponse.json({
      success: true,
      message: 'Watch history synced',
      animeId: newEntry.animeId,
      anilistId: newEntry.anilistId || 0,
      malId: newEntry.malId || 0,
      animeSlug: newEntry.animeSlug,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error'
    const status = msg.includes('FIREBASE_SERVICE_ACCOUNT') ? 503 : 500
    return NextResponse.json({ error: msg }, { status })
  }
}

export async function POST(req: NextRequest) {
  return handleCliSyncWatch(req)
}
