import { DurableObject } from 'cloudflare:workers'
import {
  PARTY_LIMITS,
  generateRoomId,
  isValidRoomId,
  sanitizeText,
  type ClientToServerEvent,
  type DirectoryRoomSummary,
  type ExposureMark,
  type ExposureTag,
  type PartyAudio,
  type PartyControlMode,
  type PartyMessage,
  type PartyPeer,
  type PartyPoll,
  type PartyRoomState,
  type ServerToClientEvent,
} from '../../../lib/party/protocol'

export interface Env {
  WATCH_ROOM: DurableObjectNamespace<WatchRoom>
  ROOM_DIRECTORY: DurableObjectNamespace<RoomDirectory>
}

interface SocketAttachment {
  peerId: string
  name: string
  avatarId: number
  isHost: boolean
  ready: boolean
  driftMs: number
  joinedAtMs: number
  rateTimestamps?: number[]
}

interface RoomRow {
  [key: string]: SqlStorageValue
  room_id: string
  host_peer_id: string
  host_secret_hash: string
  title: string
  anime_id: number
  mal_id: number | null
  episode: number
  total_episodes: number | null
  audio: string
  poster: string | null
  is_public: number
  control_mode: string
  is_playing: number
  base_position_sec: number
  updated_at_ms: number
  playback_rate: number
  scheduled_start_ms: number | null
  ready_check_id: string | null
  active_poll_json: string | null
  created_at_ms: number
  last_activity_ms: number
}

interface MessageRow {
  [key: string]: SqlStorageValue
  seq: number
  id: string
  peer_id: string
  name: string
  avatar_id: number
  is_host: number
  kind: string
  text: string
  stamp_tag: string | null
  video_time_sec: number | null
  created_at_ms: number
}

interface MarkRow {
  [key: string]: SqlStorageValue
  id: string
  peer_id: string
  name: string
  avatar_id: number
  tag: string
  text: string
  video_time_sec: number
  reactions: number
  created_at_ms: number
}

interface DirectoryRow {
  [key: string]: SqlStorageValue
  room_id: string
  title: string
  anime_id: number
  episode: number
  audio: string
  poster: string | null
  viewer_count: number
  is_playing: number
  host_name: string
  scheduled_start_ms: number | null
  updated_at_ms: number
}

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}

async function sha256Hex(input: string): Promise<string> {
  const buf = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', buf)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function safePosterUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed.startsWith('https://')) return null
  return trimmed.slice(0, 500)
}

function parsePoll(raw: string | null): PartyPoll | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as PartyPoll
    if (parsed && typeof parsed.id === 'string' && Array.isArray(parsed.options)) {
      return parsed
    }
  } catch {
    // ignore invalid json
  }
  return null
}

function toRoomState(row: RoomRow): PartyRoomState {
  return {
    roomId: row.room_id,
    title: row.title,
    animeId: row.anime_id,
    malId: row.mal_id,
    episode: row.episode,
    totalEpisodes: row.total_episodes,
    audio: row.audio === 'dub' ? 'dub' : 'sub',
    poster: row.poster,
    isPublic: row.is_public === 1,
    controlMode: row.control_mode === 'open' ? 'open' : 'host',
    hostPeerId: row.host_peer_id,
    isPlaying: row.is_playing === 1,
    basePositionSec: row.base_position_sec,
    updatedAtMs: row.updated_at_ms,
    playbackRate: row.playback_rate,
    scheduledStartMs: row.scheduled_start_ms,
    readyCheckId: row.ready_check_id,
    activePoll: parsePoll(row.active_poll_json),
    createdAtMs: row.created_at_ms,
    lastActivityMs: row.last_activity_ms,
  }
}

export class RoomDirectory extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS public_rooms (
          room_id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          anime_id INTEGER NOT NULL,
          episode INTEGER NOT NULL,
          audio TEXT NOT NULL,
          poster TEXT,
          viewer_count INTEGER NOT NULL,
          is_playing INTEGER NOT NULL,
          host_name TEXT NOT NULL,
          scheduled_start_ms INTEGER,
          updated_at_ms INTEGER NOT NULL
        )
      `)
    })
  }

  async upsertRoom(summary: DirectoryRoomSummary): Promise<void> {
    this.ctx.storage.sql.exec(
      `INSERT INTO public_rooms (
        room_id, title, anime_id, episode, audio, poster, viewer_count, is_playing, host_name, scheduled_start_ms, updated_at_ms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(room_id) DO UPDATE SET
        title = excluded.title,
        anime_id = excluded.anime_id,
        episode = excluded.episode,
        audio = excluded.audio,
        poster = excluded.poster,
        viewer_count = excluded.viewer_count,
        is_playing = excluded.is_playing,
        host_name = excluded.host_name,
        scheduled_start_ms = excluded.scheduled_start_ms,
        updated_at_ms = excluded.updated_at_ms`,
      summary.roomId,
      summary.title,
      summary.animeId,
      summary.episode,
      summary.audio,
      summary.poster,
      summary.viewerCount,
      summary.isPlaying ? 1 : 0,
      summary.hostName,
      summary.scheduledStartMs,
      summary.updatedAtMs
    )
  }

  async removeRoom(roomId: string): Promise<void> {
    this.ctx.storage.sql.exec('DELETE FROM public_rooms WHERE room_id = ?', roomId)
  }

  async listRooms(): Promise<DirectoryRoomSummary[]> {
    const cutoff = Date.now() - PARTY_LIMITS.ROOM_IDLE_TTL_MS
    this.ctx.storage.sql.exec('DELETE FROM public_rooms WHERE updated_at_ms < ?', cutoff)
    const rows = this.ctx.storage.sql
      .exec<DirectoryRow>('SELECT * FROM public_rooms ORDER BY viewer_count DESC, updated_at_ms DESC LIMIT 40')
      .toArray()
    return rows.map((r) => ({
      roomId: r.room_id,
      title: r.title,
      animeId: r.anime_id,
      episode: r.episode,
      audio: r.audio === 'dub' ? 'dub' : 'sub',
      poster: r.poster,
      viewerCount: r.viewer_count,
      isPlaying: r.is_playing === 1,
      hostName: r.host_name,
      scheduledStartMs: r.scheduled_start_ms,
      updatedAtMs: r.updated_at_ms,
    }))
  }
}

export class WatchRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          room_id TEXT NOT NULL,
          host_peer_id TEXT NOT NULL,
          host_secret_hash TEXT NOT NULL,
          title TEXT NOT NULL,
          anime_id INTEGER NOT NULL,
          mal_id INTEGER,
          episode INTEGER NOT NULL,
          total_episodes INTEGER,
          audio TEXT NOT NULL,
          poster TEXT,
          is_public INTEGER NOT NULL,
          control_mode TEXT NOT NULL,
          is_playing INTEGER NOT NULL,
          base_position_sec REAL NOT NULL,
          updated_at_ms INTEGER NOT NULL,
          playback_rate REAL NOT NULL,
          scheduled_start_ms INTEGER,
          ready_check_id TEXT,
          active_poll_json TEXT,
          created_at_ms INTEGER NOT NULL,
          last_activity_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS messages (
          seq INTEGER PRIMARY KEY AUTOINCREMENT,
          id TEXT NOT NULL,
          peer_id TEXT NOT NULL,
          name TEXT NOT NULL,
          avatar_id INTEGER NOT NULL,
          is_host INTEGER NOT NULL,
          kind TEXT NOT NULL,
          text TEXT NOT NULL,
          stamp_tag TEXT,
          video_time_sec REAL,
          created_at_ms INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS scene_marks (
          id TEXT PRIMARY KEY,
          peer_id TEXT NOT NULL,
          name TEXT NOT NULL,
          avatar_id INTEGER NOT NULL,
          tag TEXT NOT NULL,
          text TEXT NOT NULL,
          video_time_sec REAL NOT NULL,
          reactions INTEGER NOT NULL,
          created_at_ms INTEGER NOT NULL
        );
      `)
    })
  }

  private getRoomRow(): RoomRow | null {
    const rows = this.ctx.storage.sql.exec<RoomRow>('SELECT * FROM room_state WHERE id = 1').toArray()
    return rows[0] ?? null
  }

  private getPeers(): PartyPeer[] {
    const peers: PartyPeer[] = []
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null
      if (!att) continue
      peers.push({
        peerId: att.peerId,
        name: att.name,
        avatarId: att.avatarId,
        isHost: att.isHost,
        ready: att.ready,
        driftMs: att.driftMs,
        joinedAtMs: att.joinedAtMs,
      })
    }
    return peers.sort((a, b) => Number(b.isHost) - Number(a.isHost) || a.joinedAtMs - b.joinedAtMs)
  }

  private getRecentMessages(): PartyMessage[] {
    const rows = this.ctx.storage.sql
      .exec<MessageRow>(
        'SELECT * FROM messages ORDER BY seq DESC LIMIT ?',
        PARTY_LIMITS.MAX_MESSAGES_HISTORY
      )
      .toArray()
      .reverse()
    return rows.map((r) => ({
      id: r.id,
      peerId: r.peer_id,
      name: r.name,
      avatarId: r.avatar_id,
      isHost: r.is_host === 1,
      kind: r.kind === 'stamp' ? 'stamp' : r.kind === 'system' ? 'system' : 'chat',
      text: r.text,
      stampTag: (r.stamp_tag as ExposureTag | null) ?? null,
      videoTimeSec: r.video_time_sec,
      createdAtMs: r.created_at_ms,
    }))
  }

  private getSceneMarks(): ExposureMark[] {
    const rows = this.ctx.storage.sql
      .exec<MarkRow>(
        'SELECT * FROM scene_marks ORDER BY video_time_sec ASC, created_at_ms ASC LIMIT ?',
        PARTY_LIMITS.MAX_SCENE_MARKS
      )
      .toArray()
    return rows.map((r) => ({
      id: r.id,
      peerId: r.peer_id,
      name: r.name,
      avatarId: r.avatar_id,
      tag: (r.tag as ExposureTag) || 'note',
      text: r.text,
      videoTimeSec: r.video_time_sec,
      reactions: r.reactions,
      createdAtMs: r.created_at_ms,
    }))
  }

  private broadcast(payload: ServerToClientEvent, excludeWs?: WebSocket): void {
    const encoded = JSON.stringify(payload)
    for (const ws of this.ctx.getWebSockets()) {
      if (excludeWs && ws === excludeWs) continue
      try {
        ws.send(encoded)
      } catch {
        // Ignore broken sockets; webSocketClose/Error handles cleanup
      }
    }
  }

  private async touchActivityAndSyncDirectory(row: RoomRow): Promise<void> {
    const now = Date.now()
    this.ctx.storage.sql.exec('UPDATE room_state SET last_activity_ms = ? WHERE id = 1', now)
    await this.ctx.storage.setAlarm(now + PARTY_LIMITS.ROOM_IDLE_TTL_MS)

    const dir = this.env.ROOM_DIRECTORY.getByName('global')
    if (row.is_public === 1) {
      const peers = this.getPeers()
      const host = peers.find((p) => p.isHost) ?? peers[0]
      await dir.upsertRoom({
        roomId: row.room_id,
        title: row.title,
        animeId: row.anime_id,
        episode: row.episode,
        audio: row.audio === 'dub' ? 'dub' : 'sub',
        poster: row.poster,
        viewerCount: Math.max(1, peers.length),
        isPlaying: row.is_playing === 1,
        hostName: host?.name || 'Host',
        scheduledStartMs: row.scheduled_start_ms,
        updatedAtMs: now,
      })
    } else {
      await dir.removeRoom(row.room_id)
    }
  }

  async createRoom(input: {
    roomId: string
    title: string
    animeId: number
    malId?: number | null
    episode?: number
    totalEpisodes?: number | null
    audio?: PartyAudio
    poster?: string | null
    isPublic?: boolean
    controlMode?: PartyControlMode
    basePositionSec?: number
    scheduledStartMs?: number | null
    hostName?: string
  }): Promise<{ room: PartyRoomState; hostToken: string }> {
    const existing = this.getRoomRow()
    if (existing) {
      throw new Error('Room ID already exists')
    }

    const hostToken = crypto.randomUUID() + crypto.randomUUID().replace(/-/g, '')
    const hostSecretHash = await sha256Hex(hostToken)
    const now = Date.now()
    const title = sanitizeText(input.title || 'Screening Room', 140) || 'Screening Room'
    const episode = Math.max(1, Math.trunc(Number(input.episode) || 1))
    const animeId = Math.max(1, Math.trunc(Number(input.animeId) || 1))
    const malId = input.malId && Number.isFinite(Number(input.malId)) ? Math.trunc(Number(input.malId)) : null
    const totalEpisodes =
      input.totalEpisodes && Number.isFinite(Number(input.totalEpisodes))
        ? Math.trunc(Number(input.totalEpisodes))
        : null
    const audio: PartyAudio = input.audio === 'dub' ? 'dub' : 'sub'
    const poster = safePosterUrl(input.poster)
    const isPublic = Boolean(input.isPublic)
    const controlMode: PartyControlMode = input.controlMode === 'open' ? 'open' : 'host'
    const basePositionSec = Math.max(0, Number(input.basePositionSec) || 0)
    const scheduledStartMs =
      input.scheduledStartMs && Number.isFinite(Number(input.scheduledStartMs))
        ? Math.trunc(Number(input.scheduledStartMs))
        : null

    this.ctx.storage.sql.exec(
      `INSERT INTO room_state (
        id, room_id, host_peer_id, host_secret_hash, title, anime_id, mal_id, episode,
        total_episodes, audio, poster, is_public, control_mode, is_playing,
        base_position_sec, updated_at_ms, playback_rate, scheduled_start_ms,
        ready_check_id, active_poll_json, created_at_ms, last_activity_ms
      ) VALUES (1, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1.0, ?, NULL, NULL, ?, ?)`,
      input.roomId,
      hostSecretHash,
      title,
      animeId,
      malId,
      episode,
      totalEpisodes,
      audio,
      poster,
      isPublic ? 1 : 0,
      controlMode,
      basePositionSec,
      now,
      scheduledStartMs,
      now,
      now
    )

    const row = this.getRoomRow()!
    await this.ctx.storage.setAlarm(now + PARTY_LIMITS.ROOM_IDLE_TTL_MS)

    if (isPublic) {
      const dir = this.env.ROOM_DIRECTORY.getByName('global')
      await dir.upsertRoom({
        roomId: row.room_id,
        title: row.title,
        animeId: row.anime_id,
        episode: row.episode,
        audio,
        poster,
        viewerCount: 1,
        isPlaying: false,
        hostName: sanitizeText(input.hostName || 'Host', 36) || 'Host',
        scheduledStartMs,
        updatedAtMs: now,
      })
    }

    return { room: toRoomState(row), hostToken }
  }

  async getSnapshot(): Promise<{ room: PartyRoomState; viewerCount: number } | null> {
    const row = this.getRoomRow()
    if (!row) return null
    return {
      room: toRoomState(row),
      viewerCount: this.ctx.getWebSockets().length,
    }
  }

  async fetch(request: Request): Promise<Response> {
    const upgrade = request.headers.get('Upgrade')
    if (upgrade?.toLowerCase() !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 })
    }

    const row = this.getRoomRow()
    if (!row) {
      return new Response('Room not found or expired', { status: 404 })
    }

    const currentSockets = this.ctx.getWebSockets()
    if (currentSockets.length >= PARTY_LIMITS.MAX_ROOM_VIEWERS) {
      return new Response('Room is full', { status: 429 })
    }

    const url = new URL(request.url)
    const rawPeerId = sanitizeText(url.searchParams.get('peerId') || '', 64)
    const peerId = rawPeerId || crypto.randomUUID().slice(0, 12)
    const name = sanitizeText(url.searchParams.get('name') || 'Animator', 32) || 'Animator'
    const avatarIdRaw = Number(url.searchParams.get('avatarId'))
    const avatarId = Number.isFinite(avatarIdRaw) ? Math.max(0, Math.trunc(avatarIdRaw)) : 0
    const hostToken = url.searchParams.get('hostToken') || ''
    const hostTokenHash = hostToken ? await sha256Hex(hostToken) : ''
    const matchesHostSecret = Boolean(hostTokenHash && hostTokenHash === row.host_secret_hash)

    // Reclaim host cleanly if token matches, or match transferred host peerId
    let isHost = matchesHostSecret || (row.host_peer_id !== '' && row.host_peer_id === peerId)
    if (isHost && row.host_peer_id !== peerId) {
      this.ctx.storage.sql.exec('UPDATE room_state SET host_peer_id = ? WHERE id = 1', peerId)
      row.host_peer_id = peerId
    }

    // Close any duplicate connection with the exact same peerId
    for (const existing of currentSockets) {
      const att = existing.deserializeAttachment() as SocketAttachment | null
      if (att?.peerId === peerId) {
        try {
          existing.close(4000, 'Replaced by new session')
        } catch {
          // ignore
        }
      }
    }

    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)
    const now = Date.now()
    const attachment: SocketAttachment = {
      peerId,
      name,
      avatarId,
      isHost,
      ready: false,
      driftMs: 0,
      joinedAtMs: now,
      rateTimestamps: [],
    }

    this.ctx.acceptWebSocket(server)
    server.serializeAttachment(attachment)

    const updatedRow = this.getRoomRow() ?? row
    const peers = this.getPeers()
    const hello: ServerToClientEvent = {
      type: 'hello',
      serverNowMs: now,
      selfPeerId: peerId,
      isHost,
      room: toRoomState(updatedRow),
      peers,
      messages: this.getRecentMessages(),
      sceneMarks: this.getSceneMarks(),
    }
    server.send(JSON.stringify(hello))

    this.broadcast({ type: 'presence', peers, hostPeerId: updatedRow.host_peer_id }, server)
    void this.touchActivityAndSyncDirectory(updatedRow).catch(() => {})

    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return
    if (message.length > 4096) {
      ws.send(JSON.stringify({ type: 'error', message: 'Payload too large' } satisfies ServerToClientEvent))
      return
    }

    let evt: ClientToServerEvent
    try {
      evt = JSON.parse(message) as ClientToServerEvent
    } catch {
      return
    }
    if (!evt || typeof evt !== 'object' || !('type' in evt)) return

    const att = ws.deserializeAttachment() as SocketAttachment | null
    const row = this.getRoomRow()
    if (!att || !row) return

    const now = Date.now()

    if (evt.type === 'time_sync') {
      ws.send(
        JSON.stringify({
          type: 'time_sync_ack',
          clientSentMs: Number(evt.clientSentMs) || now,
          serverNowMs: now,
        } satisfies ServerToClientEvent)
      )
      return
    }

    if (evt.type === 'telemetry') {
      const driftMs = Math.max(-60000, Math.min(60000, Math.round(Number(evt.driftMs) || 0)))
      att.driftMs = driftMs
      ws.serializeAttachment(att)
      this.broadcast({ type: 'presence', peers: this.getPeers(), hostPeerId: row.host_peer_id })
      return
    }

    if (evt.type === 'playback_control') {
      if (!att.isHost && row.control_mode !== 'open') {
        ws.send(JSON.stringify({ type: 'error', message: 'Only the host can control playback' } satisfies ServerToClientEvent))
        return
      }

      const nextPos = Math.max(0, Number(evt.basePositionSec) || 0)
      let nextPlaying = row.is_playing === 1
      let nextRate = row.playback_rate || 1
      let nextEp = row.episode
      let nextAudio: PartyAudio = row.audio === 'dub' ? 'dub' : 'sub'
      let nextScheduled = row.scheduled_start_ms

      switch (evt.action) {
        case 'play':
          nextPlaying = true
          nextScheduled = null
          break
        case 'pause':
          nextPlaying = false
          break
        case 'seek':
        case 'skip_intro':
          break
        case 'rate': {
          const r = Number(evt.playbackRate)
          if ([0.5, 1, 1.25, 1.5, 2].includes(r)) nextRate = r
          break
        }
        case 'episode': {
          const ep = Math.trunc(Number(evt.episode) || 0)
          if (ep >= 1 && (!row.total_episodes || ep <= row.total_episodes)) {
            nextEp = ep
            nextPlaying = true
            nextScheduled = null
          }
          break
        }
        case 'audio':
          nextAudio = evt.audio === 'dub' ? 'dub' : 'sub'
          break
      }

      this.ctx.storage.sql.exec(
        `UPDATE room_state
         SET is_playing = ?, base_position_sec = ?, updated_at_ms = ?, playback_rate = ?,
             episode = ?, audio = ?, scheduled_start_ms = ?, last_activity_ms = ?
         WHERE id = 1`,
        nextPlaying ? 1 : 0,
        nextPos,
        now,
        nextRate,
        nextEp,
        nextAudio,
        nextScheduled,
        now
      )

      const updated = this.getRoomRow()!
      this.broadcast({
        type: 'state_sync',
        room: toRoomState(updated),
        actorPeerId: att.peerId,
        reason: evt.action,
      })

      if (evt.action === 'episode' || evt.action === 'audio') {
        const sysText =
          evt.action === 'episode'
            ? `${att.name} switched to Episode ${nextEp}`
            : `${att.name} switched audio to ${nextAudio.toUpperCase()}`
        this.persistAndBroadcastSystemMsg(sysText, att, now)
      }
      await this.touchActivityAndSyncDirectory(updated)
      return
    }

    if (evt.type === 'room_settings') {
      if (!att.isHost) {
        ws.send(JSON.stringify({ type: 'error', message: 'Host permission required' } satisfies ServerToClientEvent))
        return
      }
      const nextControl = evt.controlMode ? (evt.controlMode === 'open' ? 'open' : 'host') : row.control_mode
      const nextPublic = typeof evt.isPublic === 'boolean' ? (evt.isPublic ? 1 : 0) : row.is_public
      const nextSchedule =
        evt.scheduledStartMs === null
          ? null
          : typeof evt.scheduledStartMs === 'number' && Number.isFinite(evt.scheduledStartMs)
            ? Math.trunc(evt.scheduledStartMs)
            : row.scheduled_start_ms

      this.ctx.storage.sql.exec(
        'UPDATE room_state SET control_mode = ?, is_public = ?, scheduled_start_ms = ?, last_activity_ms = ? WHERE id = 1',
        nextControl,
        nextPublic,
        nextSchedule,
        now
      )
      const updated = this.getRoomRow()!
      this.broadcast({ type: 'state_sync', room: toRoomState(updated), actorPeerId: att.peerId, reason: 'settings' })
      await this.touchActivityAndSyncDirectory(updated)
      return
    }

    if (evt.type === 'host_action') {
      if (!att.isHost || !evt.targetPeerId || evt.targetPeerId === att.peerId) return
      for (const peerWs of this.ctx.getWebSockets()) {
        const targetAtt = peerWs.deserializeAttachment() as SocketAttachment | null
        if (!targetAtt || targetAtt.peerId !== evt.targetPeerId) continue

        if (evt.action === 'kick') {
          try {
            peerWs.send(JSON.stringify({ type: 'kicked', reason: 'Removed by room host' } satisfies ServerToClientEvent))
            peerWs.close(4003, 'Removed by host')
          } catch {
            // ignore
          }
          this.persistAndBroadcastSystemMsg(`${targetAtt.name} was removed by host`, att, now)
          break
        }

        if (evt.action === 'transfer_host') {
          att.isHost = false
          targetAtt.isHost = true
          ws.serializeAttachment(att)
          peerWs.serializeAttachment(targetAtt)
          this.ctx.storage.sql.exec(
            'UPDATE room_state SET host_peer_id = ?, last_activity_ms = ? WHERE id = 1',
            targetAtt.peerId,
            now
          )
          const updated = this.getRoomRow()!
          this.broadcast({ type: 'presence', peers: this.getPeers(), hostPeerId: updated.host_peer_id })
          this.broadcast({ type: 'state_sync', room: toRoomState(updated), actorPeerId: att.peerId, reason: 'host_transfer' })
          this.persistAndBroadcastSystemMsg(`${targetAtt.name} is now room host`, att, now)
          await this.touchActivityAndSyncDirectory(updated)
          break
        }
      }
      return
    }

    if (evt.type === 'ready_check_start') {
      if (!att.isHost) return
      const checkId = crypto.randomUUID().slice(0, 8)
      this.ctx.storage.sql.exec('UPDATE room_state SET ready_check_id = ?, last_activity_ms = ? WHERE id = 1', checkId, now)
      for (const peerWs of this.ctx.getWebSockets()) {
        const pAtt = peerWs.deserializeAttachment() as SocketAttachment | null
        if (!pAtt) continue
        pAtt.ready = pAtt.peerId === att.peerId
        peerWs.serializeAttachment(pAtt)
      }
      this.broadcast({ type: 'ready_check', readyCheckId: checkId, peers: this.getPeers() })
      return
    }

    if (evt.type === 'ready_check_ack') {
      if (!row.ready_check_id || evt.readyCheckId !== row.ready_check_id) return
      att.ready = Boolean(evt.ready)
      ws.serializeAttachment(att)
      this.broadcast({ type: 'ready_check', readyCheckId: row.ready_check_id, peers: this.getPeers() })
      return
    }

    if (evt.type === 'poll_create') {
      if (!att.isHost) return
      const question = sanitizeText(evt.question, 140)
      const options = Array.isArray(evt.options)
        ? evt.options.map((o) => sanitizeText(o, 60)).filter(Boolean).slice(0, PARTY_LIMITS.MAX_POLL_OPTIONS)
        : []
      if (!question || options.length < 2) return
      const poll: PartyPoll = {
        id: crypto.randomUUID().slice(0, 8),
        question,
        options,
        votes: {},
        closed: false,
        createdAtMs: now,
      }
      this.ctx.storage.sql.exec(
        'UPDATE room_state SET active_poll_json = ?, last_activity_ms = ? WHERE id = 1',
        JSON.stringify(poll),
        now
      )
      this.broadcast({ type: 'poll_update', poll })
      return
    }

    if (evt.type === 'poll_vote') {
      const poll = parsePoll(row.active_poll_json)
      if (!poll || poll.closed || poll.id !== evt.pollId) return
      const idx = Math.trunc(Number(evt.optionIndex))
      if (idx < 0 || idx >= poll.options.length) return
      poll.votes[att.peerId] = idx
      this.ctx.storage.sql.exec(
        'UPDATE room_state SET active_poll_json = ?, last_activity_ms = ? WHERE id = 1',
        JSON.stringify(poll),
        now
      )
      this.broadcast({ type: 'poll_update', poll })
      return
    }

    if (evt.type === 'poll_close') {
      if (!att.isHost) return
      const poll = parsePoll(row.active_poll_json)
      if (!poll || poll.id !== evt.pollId) return
      poll.closed = true
      this.ctx.storage.sql.exec(
        'UPDATE room_state SET active_poll_json = ?, last_activity_ms = ? WHERE id = 1',
        JSON.stringify(poll),
        now
      )
      this.broadcast({ type: 'poll_update', poll })
      return
    }

    if (evt.type === 'stamp_reaction') {
      const markId = sanitizeText(evt.markId, 64)
      if (!markId) return
      this.ctx.storage.sql.exec(
        'UPDATE scene_marks SET reactions = reactions + 1 WHERE id = ?',
        markId
      )
      const rows = this.ctx.storage.sql.exec<{ reactions: number }>('SELECT reactions FROM scene_marks WHERE id = ?', markId).toArray()
      if (rows[0]) {
        this.broadcast({ type: 'stamp_reaction', markId, reactions: rows[0].reactions })
      }
      return
    }

    if (evt.type === 'chat') {
      const recent = (att.rateTimestamps || []).filter((ts) => now - ts < PARTY_LIMITS.CHAT_RATE_WINDOW_MS)
      if (recent.length >= PARTY_LIMITS.CHAT_RATE_MAX_BURST) {
        ws.send(JSON.stringify({ type: 'error', message: 'Slow down a moment before sending again.' } satisfies ServerToClientEvent))
        return
      }
      recent.push(now)
      att.rateTimestamps = recent
      ws.serializeAttachment(att)

      const isStamp = evt.kind === 'stamp'
      const text = sanitizeText(evt.text, isStamp ? PARTY_LIMITS.MAX_SCENE_NOTE_LEN : PARTY_LIMITS.MAX_CHAT_LEN)
      if (!text) return

      const stampTag: ExposureTag | null = isStamp
        ? (['peak', 'hype', 'twist', 'cry', 'note'].includes(String(evt.stampTag)) ? evt.stampTag! : 'note')
        : null
      const videoTimeSec =
        typeof evt.videoTimeSec === 'number' && Number.isFinite(evt.videoTimeSec) && evt.videoTimeSec >= 0
          ? Math.round(evt.videoTimeSec * 10) / 10
          : null

      const msgId = crypto.randomUUID().slice(0, 12)
      this.ctx.storage.sql.exec(
        `INSERT INTO messages (id, peer_id, name, avatar_id, is_host, kind, text, stamp_tag, video_time_sec, created_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        msgId,
        att.peerId,
        att.name,
        att.avatarId,
        att.isHost ? 1 : 0,
        isStamp ? 'stamp' : 'chat',
        text,
        stampTag,
        videoTimeSec,
        now
      )
      this.ctx.storage.sql.exec(
        `DELETE FROM messages WHERE seq NOT IN (
          SELECT seq FROM messages ORDER BY seq DESC LIMIT ?
        )`,
        PARTY_LIMITS.MAX_MESSAGES_HISTORY
      )

      let createdMark: ExposureMark | null = null
      if (isStamp && videoTimeSec !== null && stampTag) {
        const markId = crypto.randomUUID().slice(0, 12)
        this.ctx.storage.sql.exec(
          `INSERT INTO scene_marks (id, peer_id, name, avatar_id, tag, text, video_time_sec, reactions, created_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
          markId,
          att.peerId,
          att.name,
          att.avatarId,
          stampTag,
          text,
          videoTimeSec,
          now
        )
        this.ctx.storage.sql.exec(
          `DELETE FROM scene_marks WHERE id NOT IN (
            SELECT id FROM scene_marks ORDER BY created_at_ms DESC LIMIT ?
          )`,
          PARTY_LIMITS.MAX_SCENE_MARKS
        )
        createdMark = {
          id: markId,
          peerId: att.peerId,
          name: att.name,
          avatarId: att.avatarId,
          tag: stampTag,
          text,
          videoTimeSec,
          reactions: 1,
          createdAtMs: now,
        }
      }

      const outMsg: PartyMessage = {
        id: msgId,
        peerId: att.peerId,
        name: att.name,
        avatarId: att.avatarId,
        isHost: att.isHost,
        kind: isStamp ? 'stamp' : 'chat',
        text,
        stampTag,
        videoTimeSec,
        createdAtMs: now,
      }
      this.broadcast({ type: 'chat', message: outMsg, mark: createdMark })
      await this.ctx.storage.setAlarm(now + PARTY_LIMITS.ROOM_IDLE_TTL_MS)
    }
  }

  private persistAndBroadcastSystemMsg(text: string, actor: SocketAttachment, now: number): void {
    const id = crypto.randomUUID().slice(0, 12)
    this.ctx.storage.sql.exec(
      `INSERT INTO messages (id, peer_id, name, avatar_id, is_host, kind, text, stamp_tag, video_time_sec, created_at_ms)
       VALUES (?, ?, ?, ?, ?, 'system', ?, NULL, NULL, ?)`,
      id,
      actor.peerId,
      actor.name,
      actor.avatarId,
      actor.isHost ? 1 : 0,
      text,
      now
    )
    this.broadcast({
      type: 'chat',
      message: {
        id,
        peerId: actor.peerId,
        name: actor.name,
        avatarId: actor.avatarId,
        isHost: actor.isHost,
        kind: 'system',
        text,
        createdAtMs: now,
      },
    })
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const row = this.getRoomRow()
    if (!row) return
    const peers = this.getPeers().filter((p) => {
      const att = ws.deserializeAttachment() as SocketAttachment | null
      return !att || p.peerId !== att.peerId
    })
    this.broadcast({ type: 'presence', peers, hostPeerId: row.host_peer_id }, ws)
    if (row.is_public === 1) {
      const dir = this.env.ROOM_DIRECTORY.getByName('global')
      if (peers.length === 0) {
        await dir.removeRoom(row.room_id)
      } else {
        await this.touchActivityAndSyncDirectory(row).catch(() => {})
      }
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws)
  }

  async alarm(): Promise<void> {
    const row = this.getRoomRow()
    if (!row) return
    const activeSockets = this.ctx.getWebSockets().length
    if (activeSockets > 0 || Date.now() - row.last_activity_ms < PARTY_LIMITS.ROOM_IDLE_TTL_MS - 5000) {
      await this.ctx.storage.setAlarm(Date.now() + PARTY_LIMITS.ROOM_IDLE_TTL_MS)
      return
    }
    const dir = this.env.ROOM_DIRECTORY.getByName('global')
    await dir.removeRoom(row.room_id).catch(() => {})
    await this.ctx.storage.deleteAll()
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS })
    }

    const url = new URL(request.url)
    const parts = url.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)

    if (parts[0] === 'health' || url.pathname === '/') {
      return Response.json({ status: 'ok', service: 'nyanime-watch-party' }, { headers: CORS_HEADERS })
    }

    // GET /rooms -> cached public directory
    if (parts[0] === 'rooms' && parts.length === 1 && request.method === 'GET') {
      const dir = env.ROOM_DIRECTORY.getByName('global')
      const rooms = await dir.listRooms()
      return Response.json(
        { rooms },
        {
          headers: {
            ...CORS_HEADERS,
            'Cache-Control': 'public, max-age=10, s-maxage=15',
          },
        }
      )
    }

    // POST /rooms -> create room
    if (parts[0] === 'rooms' && parts.length === 1 && request.method === 'POST') {
      try {
        const body = (await request.json()) as Record<string, unknown>
        const requestedId = typeof body.roomId === 'string' && isValidRoomId(body.roomId) ? body.roomId.toLowerCase() : null
        const roomId = requestedId || generateRoomId()
        const stub = env.WATCH_ROOM.getByName(roomId)
        const created = await stub.createRoom({
          roomId,
          title: String(body.title || 'Screening Room'),
          animeId: Number(body.animeId),
          malId: body.malId ? Number(body.malId) : null,
          episode: body.episode ? Number(body.episode) : 1,
          totalEpisodes: body.totalEpisodes ? Number(body.totalEpisodes) : null,
          audio: body.audio === 'dub' ? 'dub' : 'sub',
          poster: typeof body.poster === 'string' ? body.poster : null,
          isPublic: Boolean(body.isPublic),
          controlMode: body.controlMode === 'open' ? 'open' : 'host',
          basePositionSec: Number(body.basePositionSec) || 0,
          scheduledStartMs: body.scheduledStartMs ? Number(body.scheduledStartMs) : null,
          hostName: typeof body.hostName === 'string' ? body.hostName : 'Host',
        })
        return Response.json(created, { status: 201, headers: CORS_HEADERS })
      } catch (err) {
        return Response.json(
          { error: err instanceof Error ? err.message : 'Failed to create room' },
          { status: 400, headers: CORS_HEADERS }
        )
      }
    }

    // /rooms/:roomId(/ws)
    if (parts[0] === 'rooms' && parts[1] && isValidRoomId(parts[1])) {
      const roomId = parts[1].toLowerCase()
      const stub = env.WATCH_ROOM.getByName(roomId)

      if (parts[2] === 'ws') {
        return stub.fetch(request)
      }

      if (parts.length === 2 && request.method === 'GET') {
        const snap = await stub.getSnapshot()
        if (!snap) {
          return Response.json({ error: 'Room not found or expired' }, { status: 404, headers: CORS_HEADERS })
        }
        return Response.json(snap, {
          headers: { ...CORS_HEADERS, 'Cache-Control': 'no-store' },
        })
      }
    }

    return Response.json({ error: 'Not found' }, { status: 404, headers: CORS_HEADERS })
  },
}
