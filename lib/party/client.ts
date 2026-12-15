'use client'

import {
  PARTY_LIMITS,
  type PartyAudio,
  type PartyControlMode,
  type PartyRoomState,
  type DirectoryRoomSummary,
} from './protocol'

const FALLBACK_CLOUDFLARE_PARTY_URL = 'https://nyanime-watch-party.anjishnusengupta947.workers.dev'

export function getWatchPartyHttpBase(): string {
  if (typeof window !== 'undefined') {
    const override = window.localStorage.getItem('nyanime.watchPartyUrl')?.trim()
    if (override) return override.replace(/\/+$/, '')
  }
  const envUrl = process.env.NEXT_PUBLIC_WATCH_PARTY_URL?.trim()
  if (envUrl) return envUrl.replace(/\/+$/, '')
  if (typeof window !== 'undefined') {
    const { hostname, origin } = window.location
    if (hostname === 'localhost' || hostname === '127.0.0.1') {
      return 'http://127.0.0.1:8787'
    }
    // Vercel serverless functions cannot upgrade WebSockets; connect directly to the Cloudflare Durable Object Worker
    if (hostname.endsWith('.vercel.app') || hostname.endsWith('.onrender.com')) {
      return FALLBACK_CLOUDFLARE_PARTY_URL
    }
    // On Cloudflare Pages (e.g. www.nyanime.qd.je / *.pages.dev), route same-origin via /party-api edge proxy
    return `${origin}/party-api`
  }
  return ''
}

export function getWatchPartyWsBase(): string {
  const httpBase = getWatchPartyHttpBase()
  if (httpBase.startsWith('https://')) return `wss://${httpBase.slice('https://'.length)}`
  if (httpBase.startsWith('http://')) return `ws://${httpBase.slice('http://'.length)}`
  if (typeof window !== 'undefined') {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${proto}//${window.location.host}/party-api`
  }
  return ''
}

export function getOrCreatePeerId(): string {
  if (typeof window === 'undefined') return 'ssr-peer'
  const key = 'nyanime.party.peerId'
  const existing = window.sessionStorage.getItem(key)
  if (existing) return existing
  const created =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : `peer-${Math.random().toString(36).slice(2, 10)}`
  window.sessionStorage.setItem(key, created)
  return created
}

export function saveHostToken(roomId: string, token: string): void {
  if (typeof window === 'undefined' || !token) return
  try {
    window.localStorage.setItem(`nyanime.party.host.${roomId}`, token)
    window.sessionStorage.setItem(`nyanime.party.host.${roomId}`, token)
  } catch {
    // ignore storage quota errors
  }
}

export function loadHostToken(roomId: string): string {
  if (typeof window === 'undefined') return ''
  try {
    return (
      window.sessionStorage.getItem(`nyanime.party.host.${roomId}`) ||
      window.localStorage.getItem(`nyanime.party.host.${roomId}`) ||
      ''
    )
  } catch {
    return ''
  }
}

export interface CreatePartyInput {
  animeId: number
  malId?: number | null
  title: string
  episode?: number
  totalEpisodes?: number | null
  audio?: PartyAudio
  poster?: string | null
  isPublic?: boolean
  controlMode?: PartyControlMode
  basePositionSec?: number
  scheduledStartMs?: number | null
  hostName?: string
  roomId?: string
}

export async function createPartyRoom(
  input: CreatePartyInput
): Promise<{ room: PartyRoomState; hostToken: string }> {
  const base = getWatchPartyHttpBase()
  const res = await fetch(`${base}/rooms`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
  const data = (await res.json().catch(() => ({}))) as {
    room?: PartyRoomState
    hostToken?: string
    error?: string
  }
  if (!res.ok || !data.room || !data.hostToken) {
    throw new Error(data.error || `Failed to create room (${res.status})`)
  }
  saveHostToken(data.room.roomId, data.hostToken)
  return { room: data.room, hostToken: data.hostToken }
}

export async function listPublicPartyRooms(): Promise<DirectoryRoomSummary[]> {
  const base = getWatchPartyHttpBase()
  const res = await fetch(`${base}/rooms`, { cache: 'no-store' })
  if (!res.ok) return []
  const data = (await res.json().catch(() => ({}))) as { rooms?: DirectoryRoomSummary[] }
  return Array.isArray(data.rooms) ? data.rooms : []
}

export async function fetchPartyRoomSnapshot(
  roomId: string
): Promise<{ room: PartyRoomState; viewerCount: number } | null> {
  const base = getWatchPartyHttpBase()
  const res = await fetch(`${base}/rooms/${encodeURIComponent(roomId)}`, { cache: 'no-store' })
  if (!res.ok) return null
  return (await res.json().catch(() => null)) as { room: PartyRoomState; viewerCount: number } | null
}

export { PARTY_LIMITS }
