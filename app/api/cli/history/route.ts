import { NextRequest, NextResponse } from 'next/server'
import { ensureCliUserDoc, getAdminFirestore, resolveCliFirebaseUid } from '@/lib/firebase-admin'
import { resolveAnimeMetadata } from '@/lib/streaming/providers'
import { handleCliSyncWatch } from '../sync-watch/route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface RawHistoryRecord {
  animeId?: number
  animeSlug?: string
  animeTitle?: string
  episodeId?: number
  category?: string
  progress?: number
  watchTime?: number
  timestamp?: number
  duration?: number
  totalEpisodes?: number
  lastWatched?: { toDate?: () => Date } | string | number
}

function toMs(val: RawHistoryRecord['lastWatched'], fallbackSec?: number): number {
  if (val && typeof val === 'object' && typeof val.toDate === 'function') {
    return val.toDate().getTime()
  }
  const primitive = typeof val === 'string' || typeof val === 'number' ? val : (fallbackSec || 0) * 1000
  const d = new Date(primitive)
  return Number.isFinite(d.getTime()) ? d.getTime() : Date.now()
}

export async function GET(req: NextRequest) {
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

    const db = getAdminFirestore()
    let userDoc
    try {
      ;({ userDoc } = await ensureCliUserDoc(db, firebaseUid))
    } catch {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const userData = userDoc.data() || {}
    const rawHistory: RawHistoryRecord[] = Array.isArray(userData.history) ? [...userData.history] : []

    rawHistory.sort((a, b) => toMs(b.lastWatched, b.timestamp) - toMs(a.lastWatched, a.timestamp))

    const history = await Promise.all(
      rawHistory.slice(0, 50).map(async (item) => {
        const lastWatchedMs = toMs(item.lastWatched, item.timestamp)
        const numericId = Number(item.animeId) || 0

        let animeSlug = typeof item.animeSlug === 'string' ? item.animeSlug.trim() : ''
        let animeTitle = typeof item.animeTitle === 'string' ? item.animeTitle.trim() : ''
        let totalEpisodes = Number(item.totalEpisodes) || 0

        if (numericId > 0 && (!animeSlug || !animeTitle)) {
          const meta = await resolveAnimeMetadata(numericId, { malId: numericId }).catch(() => null)
          if (meta) {
            if (!animeSlug) animeSlug = meta.anilistId ? `anilist::${meta.anilistId}` : `mal::${numericId}`
            if (!animeTitle) animeTitle = meta.titles?.english || meta.titles?.romaji || `Anime #${numericId}`
            if (!totalEpisodes && meta.episodeCount) totalEpisodes = meta.episodeCount
          }
        }
        if (!animeSlug && numericId > 0) animeSlug = `mal::${numericId}`

        return {
          animeId: numericId,
          animeSlug,
          animeTitle,
          episodeNum: Number(item.episodeId) || 1,
          category: item.category === 'dub' ? 'dub' : 'sub',
          progress: Number(item.progress) || 0,
          watchTime: Number(item.watchTime ?? item.timestamp) || 0,
          duration: Number(item.duration) || 0,
          totalEpisodes,
          timestamp: lastWatchedMs,
          lastWatched: new Date(lastWatchedMs).toISOString(),
        }
      })
    )

    return NextResponse.json({ success: true, history })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error'
    const status = msg.includes('FIREBASE_SERVICE_ACCOUNT') ? 503 : 500
    return NextResponse.json({ error: msg }, { status })
  }
}

export async function POST(req: NextRequest) {
  return handleCliSyncWatch(req)
}
