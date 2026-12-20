import { NextRequest, NextResponse } from 'next/server'
import { ensureCliUserDoc, getAdminFirestore, resolveCliFirebaseUid } from '@/lib/firebase-admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    let firebaseUid: string | null = null
    try {
      firebaseUid = await resolveCliFirebaseUid(req)
    } catch {
      return NextResponse.json({ valid: false, error: 'Invalid authentication token' }, { status: 401 })
    }

    if (!firebaseUid) {
      return NextResponse.json(
        { valid: false, error: 'Missing or invalid authentication credentials' },
        { status: 401 }
      )
    }

    const db = getAdminFirestore()
    let userDoc
    try {
      ;({ userDoc } = await ensureCliUserDoc(db, firebaseUid))
    } catch (err) {
      if (err instanceof Error && err.message === 'BLOCKED_EMAIL') {
        return NextResponse.json({ valid: false, error: 'This account is not permitted.' }, { status: 403 })
      }
      return NextResponse.json({ valid: false, error: 'User not found' }, { status: 404 })
    }

    const data = userDoc.data() || {}
    return NextResponse.json({
      valid: true,
      uid: firebaseUid,
      username: data.username || data.displayName || data.email?.split('@')[0] || 'User',
      photoUrl: data.avatar || data.photoURL || null,
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Internal server error'
    const status = msg.includes('FIREBASE_SERVICE_ACCOUNT') ? 503 : 500
    return NextResponse.json({ valid: false, error: msg }, { status })
  }
}
