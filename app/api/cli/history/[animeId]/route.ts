import { NextRequest, NextResponse } from 'next/server'
import { getAdminFirestore, resolveCliFirebaseUid } from '@/lib/firebase-admin'
import {
  historyRecordMatchesTarget,
  upsertTombstone,
  type RawCloudHistoryRecord,
} from '@/lib/history-sync'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ animeId: string }> }
) {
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

    const { animeId } = await context.params
    const rawTarget = decodeURIComponent(String(animeId || '')).trim()
    const anilistMatch = rawTarget.match(/^anilist::(\d+)$/i)
    const malMatch = rawTarget.match(/^mal::(\d+)$/i)
    const numericTarget = Number(rawTarget) || 0
    const db = getAdminFirestore()
    const userRef = db.collection('users').doc(firebaseUid)
    const userDoc = await userRef.get()

    if (!userDoc.exists) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const userData = userDoc.data() || {}
    const currentHistory = Array.isArray(userData.history)
      ? (userData.history as RawCloudHistoryRecord[])
      : []
    const target = {
      animeId: anilistMatch ? Number(anilistMatch[1]) : malMatch ? Number(malMatch[1]) : numericTarget,
      anilistId: anilistMatch ? Number(anilistMatch[1]) : undefined,
      malId: malMatch ? Number(malMatch[1]) : undefined,
      animeSlug: anilistMatch || malMatch ? rawTarget : undefined,
    }
    const filtered = currentHistory.filter((item) => !historyRecordMatchesTarget(item, target))
    const nextTombstones = upsertTombstone(userData.historyTombstones, target, Date.now())

    await userRef.update({ history: filtered, historyTombstones: nextTombstones })
    return NextResponse.json({ success: true })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error'
    const status = msg.includes('FIREBASE_SERVICE_ACCOUNT') ? 503 : 500
    return NextResponse.json({ error: msg }, { status })
  }
}
