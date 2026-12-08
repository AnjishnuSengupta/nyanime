import { NextRequest, NextResponse } from 'next/server'
import {
  ensureCliUserDoc,
  getAdminFirestore,
  resolveCliAnimeMetadata,
  resolveCliFirebaseUid,
} from '@/lib/firebase-admin'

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

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
    const animeSlug = body.animeSlug
    const animeTitle = body.animeTitle
    const episodeNum = body.episodeNum
    const providedMalId = body.malId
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

    const resolvedMeta = await resolveCliAnimeMetadata({ animeSlug, animeTitle, providedMalId })
    const db = getAdminFirestore()

    let userRef
    let userDoc
    try {
      ;({ userRef, userDoc } = await ensureCliUserDoc(db, firebaseUid))
    } catch {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const userData = userDoc.data() || {}
    let history = Array.isArray(userData.history) ? [...userData.history] : []

    const animeId = resolvedMeta.malId
    const parsedEp = parseInt(String(episodeNum ?? '1'), 10)
    const episodeId = Number.isSafeInteger(parsedEp) && parsedEp > 0 ? parsedEp : 1
    const parsedWatchTime = Math.max(0, Math.floor(Number(watchTime) || 0))
    const parsedDuration = Math.max(0, Math.floor(Number(duration) || 0))
    const parsedTotalEps = Math.max(0, Math.floor(Number(totalEpisodes) || 0))
    const computedProgress =
      parsedDuration > 0
        ? Math.min(100, Math.round((parsedWatchTime / parsedDuration) * 100))
        : Math.max(0, Math.min(100, Math.round(Number(providedProgress) || 0)))

    const existingIndex = history.findIndex((item: { animeId?: number; animeSlug?: string }) => {
      if (animeId > 0 && Number(item.animeId) === animeId) return true
      return Boolean(resolvedMeta.animeSlug && item.animeSlug === resolvedMeta.animeSlug)
    })

    const now = new Date()
    const newEntry = {
      animeId,
      episodeId,
      progress: computedProgress,
      timestamp: parsedWatchTime,
      watchTime: parsedWatchTime,
      duration: parsedDuration,
      totalEpisodes: parsedTotalEps,
      category: category === 'dub' ? 'dub' : 'sub',
      lastWatched: now,
      animeSlug: resolvedMeta.animeSlug,
      animeTitle: resolvedMeta.animeTitle,
    }

    if (existingIndex >= 0) {
      const existing = history[existingIndex] as Record<string, unknown>
      history.splice(existingIndex, 1)
      history.unshift({ ...existing, ...newEntry })
    } else {
      history.unshift(newEntry)
    }

    history = history.slice(0, 100)
    await userRef.update({ history })

    return NextResponse.json({
      success: true,
      message: 'Watch history synced',
      malId: animeId,
      animeSlug: resolvedMeta.animeSlug,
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
