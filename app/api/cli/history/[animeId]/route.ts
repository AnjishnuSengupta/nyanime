import { NextRequest, NextResponse } from 'next/server'
import { getAdminFirestore, resolveCliFirebaseUid } from '@/lib/firebase-admin'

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
    const rawTarget = String(animeId || '').trim()
    const numericTarget = Number(rawTarget)
    const db = getAdminFirestore()
    const userRef = db.collection('users').doc(firebaseUid)
    const userDoc = await userRef.get()

    if (!userDoc.exists) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const currentHistory = Array.isArray(userDoc.data()?.history) ? userDoc.data()!.history : []
    const filtered = currentHistory.filter((item: { animeId?: number; animeSlug?: string }) => {
      if (Number.isFinite(numericTarget) && numericTarget > 0 && Number(item.animeId) === numericTarget) {
        return false
      }
      if (rawTarget && item.animeSlug === rawTarget) return false
      return true
    })

    await userRef.update({ history: filtered })
    return NextResponse.json({ success: true })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error'
    const status = msg.includes('FIREBASE_SERVICE_ACCOUNT') ? 503 : 500
    return NextResponse.json({ error: msg }, { status })
  }
}
