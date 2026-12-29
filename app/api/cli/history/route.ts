import { NextRequest, NextResponse } from 'next/server'
import { ensureCliUserDoc, getAdminFirestore, resolveCliFirebaseUid } from '@/lib/firebase-admin'
import {
  normalizeFirestoreHistoryItem,
  pruneTombstones,
  type RawCloudHistoryRecord,
} from '@/lib/history-sync'
import { resolveAnimeMetadata } from '@/lib/streaming/providers'
import { handleCliSyncWatch } from '../sync-watch/route'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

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
    } catch (err) {
      if (err instanceof Error && err.message === 'BLOCKED_EMAIL') {
        return NextResponse.json({ error: 'This account is not permitted.' }, { status: 403 })
      }
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const userData = userDoc.data() || {}
    const rawHistory: RawCloudHistoryRecord[] = Array.isArray(userData.history) ? [...userData.history] : []

    const normalized = rawHistory
      .map((item) => normalizeFirestoreHistoryItem(item))
      .filter((item): item is NonNullable<typeof item> => Boolean(item))
      .sort((a, b) => b.lastWatchedMs - a.lastWatchedMs)

    const history = await Promise.all(
      normalized.slice(0, 50).map(async (item) => {
        let anilistId = item.anilistId
        let malId = item.malId
        let animeSlug = item.animeSlug
        let animeTitle = item.animeTitle
        let totalEpisodes = item.totalEpisodes

        if ((!animeSlug || !animeTitle || /^Anime #\d+$/.test(animeTitle)) && (anilistId > 0 || malId > 0)) {
          const meta = await resolveAnimeMetadata(anilistId || malId, {
            ...(malId > 0 ? { malId } : {}),
          }).catch(() => null)
          if (meta) {
            if (!anilistId && meta.anilistId) anilistId = meta.anilistId
            if (!malId && meta.malId) malId = meta.malId
            if (anilistId > 0) animeSlug = `anilist::${anilistId}`
            else if (malId > 0 && !animeSlug) animeSlug = `mal::${malId}`
            if (!animeTitle || /^Anime #\d+$/.test(animeTitle)) {
              animeTitle = meta.titles?.english || meta.titles?.romaji || animeTitle
            }
            if (!totalEpisodes && meta.episodeCount) totalEpisodes = meta.episodeCount
          }
        }

        return {
          animeId: anilistId || malId || item.animeId,
          ...(anilistId > 0 ? { anilistId } : {}),
          ...(malId > 0 ? { malId } : {}),
          animeSlug,
          animeTitle,
          episodeNum: item.episodeId,
          category: item.category,
          progress: item.progress,
          watchTime: item.watchTime,
          duration: item.duration,
          totalEpisodes,
          timestamp: item.lastWatchedMs,
          lastWatched: new Date(item.lastWatchedMs).toISOString(),
        }
      }),
    )

    const tombstones = pruneTombstones(userData.historyTombstones)
    const historyClearedAt =
      typeof userData.historyClearedAt === 'number' && Number.isFinite(userData.historyClearedAt)
        ? userData.historyClearedAt
        : 0

    return NextResponse.json({ success: true, history, tombstones, historyClearedAt })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error'
    const status = msg.includes('FIREBASE_SERVICE_ACCOUNT') ? 503 : 500
    return NextResponse.json({ error: msg }, { status })
  }
}

export async function POST(req: NextRequest) {
  return handleCliSyncWatch(req)
}
