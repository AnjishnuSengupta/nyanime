import { cert, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app'
import { getAuth, type Auth } from 'firebase-admin/auth'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'
import type { NextRequest } from 'next/server'
import { resolveAnimeMetadata } from '@/lib/streaming/providers'
import { providerFetch } from '@/lib/streaming/providers/http'

let adminInitialized = false
let adminInitError: string | null = null

function ensureFirebaseAdmin(): boolean {
  if (adminInitialized) return true
  if (getApps().length > 0) {
    adminInitialized = true
    return true
  }

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT
  if (!serviceAccountJson) {
    adminInitError = 'FIREBASE_SERVICE_ACCOUNT environment variable is not configured'
    return false
  }

  try {
    const serviceAccount = JSON.parse(serviceAccountJson) as ServiceAccount
    initializeApp({
      credential: cert(serviceAccount),
    })
    adminInitialized = true
    return true
  } catch (err) {
    adminInitError = err instanceof Error ? err.message : 'Invalid FIREBASE_SERVICE_ACCOUNT JSON'
    return false
  }
}

export function getAdminFirestore(): Firestore {
  if (!ensureFirebaseAdmin()) {
    throw new Error(adminInitError || 'Firebase Admin unavailable')
  }
  return getFirestore()
}

export function getAdminAuth(): Auth {
  if (!ensureFirebaseAdmin()) {
    throw new Error(adminInitError || 'Firebase Admin unavailable')
  }
  return getAuth()
}

export async function resolveCliFirebaseUid(req: NextRequest): Promise<string | null> {
  const authHeader = req.headers.get('authorization')
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const idToken = authHeader.slice(7).trim()
    if (!idToken) return null
    const decoded = await getAdminAuth().verifyIdToken(idToken)
    return decoded.uid
  }
  const rawUid = req.headers.get('x-firebase-uid')
  if (!rawUid) return null
  const trimmed = rawUid.trim()
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(trimmed)) return null
  return trimmed
}

export async function ensureCliUserDoc(db: Firestore, firebaseUid: string) {
  const userRef = db.collection('users').doc(firebaseUid)
  const userDoc = await userRef.get()
  if (userDoc.exists) {
    return { userRef, userDoc }
  }

  const authRecord = await getAdminAuth().getUser(firebaseUid)
  const fallbackName = authRecord.displayName || authRecord.email?.split('@')[0] || 'AnimeFan'
  const initialDoc = {
    id: firebaseUid,
    username: fallbackName,
    email: authRecord.email || '',
    avatar: authRecord.photoURL || null,
    createdAt: new Date(),
    watchlist: [],
    history: [],
    favorites: [],
  }
  await userRef.set(initialDoc, { merge: true })
  return { userRef, userDoc: await userRef.get() }
}

const cliMetaCache = new Map<string, { data: unknown; ts: number }>()

async function queryAniListSingle(query: string, variables: Record<string, unknown>) {
  const key = `${query.slice(0, 32)}:${JSON.stringify(variables)}`
  const cached = cliMetaCache.get(key)
  if (cached && Date.now() - cached.ts < 60 * 60 * 1000) return cached.data
  try {
    const res = await providerFetch('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
      timeoutMs: 4000,
    })
    if (!res.ok) return null
    const json = (await res.json()) as { data?: unknown }
    cliMetaCache.set(key, { data: json?.data || null, ts: Date.now() })
    return json?.data || null
  } catch {
    return null
  }
}

export async function resolveCliAnimeMetadata({
  animeSlug,
  animeTitle,
  providedMalId,
}: {
  animeSlug?: string
  animeTitle?: string
  providedMalId?: unknown
}) {
  let malId = parseInt(String(providedMalId ?? ''), 10) || 0
  if (!Number.isSafeInteger(malId) || malId < 0) malId = 0

  let resolvedSlug = typeof animeSlug === 'string' ? animeSlug.trim() : ''
  let resolvedTitle = typeof animeTitle === 'string' ? animeTitle.trim() : ''

  if (malId > 0) {
    const meta = await resolveAnimeMetadata(malId, { malId, titleEn: resolvedTitle }).catch(() => null)
    if (!resolvedSlug) resolvedSlug = meta?.anilistId ? `anilist::${meta.anilistId}` : `mal::${malId}`
    if (!resolvedTitle) resolvedTitle = meta?.titles?.english || meta?.titles?.romaji || ''
    return { malId, animeSlug: resolvedSlug, animeTitle: resolvedTitle }
  }

  const anilistMatch = resolvedSlug.match(/^anilist::(\d+)$/i) || resolvedSlug.match(/^(\d+)$/)
  if (anilistMatch) {
    const anilistId = parseInt(anilistMatch[1], 10)
    if (anilistId > 0) {
      const data = (await queryAniListSingle(
        'query ($id: Int) { Media(id: $id, type: ANIME) { id idMal title { english romaji } } }',
        { id: anilistId }
      )) as { Media?: { id?: number; idMal?: number; title?: { english?: string; romaji?: string } } } | null
      const media = data?.Media
      if (media?.idMal) {
        return {
          malId: media.idMal,
          animeSlug: `anilist::${media.id || anilistId}`,
          animeTitle: resolvedTitle || media.title?.english || media.title?.romaji || '',
        }
      }
    }
  }

  const malMatch = resolvedSlug.match(/^mal::(\d+)$/i)
  if (malMatch) {
    const parsedMal = parseInt(malMatch[1], 10)
    if (parsedMal > 0) return { malId: parsedMal, animeSlug: `mal::${parsedMal}`, animeTitle: resolvedTitle }
  }

  if (resolvedTitle) {
    const data = (await queryAniListSingle(
      'query ($q: String) { Page(perPage: 1) { media(search: $q, type: ANIME, sort: SEARCH_MATCH) { id idMal title { english romaji } } } }',
      { q: resolvedTitle }
    )) as {
      Page?: { media?: Array<{ id?: number; idMal?: number; title?: { english?: string; romaji?: string } }> }
    } | null
    const media = data?.Page?.media?.[0]
    if (media?.idMal) {
      return {
        malId: media.idMal,
        animeSlug: resolvedSlug || (media.id ? `anilist::${media.id}` : `mal::${media.idMal}`),
        animeTitle: resolvedTitle || media.title?.english || media.title?.romaji || '',
      }
    }
  }

  return { malId: 0, animeSlug: resolvedSlug, animeTitle: resolvedTitle }
}
