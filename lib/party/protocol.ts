export const PARTY_LIMITS = {
  MAX_ROOM_VIEWERS: 50,
  MAX_CHAT_LEN: 280,
  MAX_SCENE_NOTE_LEN: 140,
  MAX_MESSAGES_HISTORY: 60,
  MAX_SCENE_MARKS: 120,
  MAX_POLL_OPTIONS: 4,
  CHAT_RATE_WINDOW_MS: 2000,
  CHAT_RATE_MAX_BURST: 3,
  ROOM_IDLE_TTL_MS: 6 * 60 * 60 * 1000,
  DEFAULT_DRIFT_SOFT_SEC: 0.45,
  DEFAULT_DRIFT_HARD_SEC: 1.8,
} as const

export type PartyControlMode = 'host' | 'open'
export type PartyAudio = 'sub' | 'dub'
export type ExposureTag = 'peak' | 'twist' | 'hype' | 'cry' | 'note'

export const EXPOSURE_TAGS: Array<{ id: ExposureTag; label: string }> = [
  { id: 'peak', label: 'Peak' },
  { id: 'hype', label: 'Hype' },
  { id: 'twist', label: 'Twist' },
  { id: 'cry', label: 'Feels' },
  { id: 'note', label: 'Note' },
]

export interface PartyPeer {
  peerId: string
  name: string
  avatarId: number
  isHost: boolean
  ready: boolean
  driftMs?: number
  joinedAtMs: number
}

export interface PartyPoll {
  id: string
  question: string
  options: string[]
  votes: Record<string, number>
  closed: boolean
  createdAtMs: number
}

export interface PartyRoomState {
  roomId: string
  title: string
  animeId: number
  malId: number | null
  episode: number
  totalEpisodes: number | null
  audio: PartyAudio
  poster: string | null
  isPublic: boolean
  controlMode: PartyControlMode
  hostPeerId: string
  isPlaying: boolean
  basePositionSec: number
  updatedAtMs: number
  playbackRate: number
  scheduledStartMs: number | null
  readyCheckId: string | null
  activePoll: PartyPoll | null
  createdAtMs: number
  lastActivityMs: number
}

export interface PartyMessage {
  id: string
  peerId: string
  name: string
  avatarId: number
  isHost: boolean
  kind: 'chat' | 'stamp' | 'system'
  text: string
  stampTag?: ExposureTag | null
  videoTimeSec?: number | null
  createdAtMs: number
}

export interface ExposureMark {
  id: string
  peerId: string
  name: string
  avatarId: number
  tag: ExposureTag
  text: string
  videoTimeSec: number
  reactions: number
  createdAtMs: number
}

export interface DirectoryRoomSummary {
  roomId: string
  title: string
  animeId: number
  episode: number
  audio: PartyAudio
  poster: string | null
  viewerCount: number
  isPlaying: boolean
  hostName: string
  scheduledStartMs: number | null
  updatedAtMs: number
}

export type ClientToServerEvent =
  | { type: 'time_sync'; clientSentMs: number }
  | {
      type: 'playback_control'
      action: 'play' | 'pause' | 'seek' | 'rate' | 'episode' | 'audio' | 'skip_intro'
      basePositionSec: number
      playbackRate?: number
      episode?: number
      audio?: PartyAudio
    }
  | {
      type: 'room_settings'
      controlMode?: PartyControlMode
      isPublic?: boolean
      scheduledStartMs?: number | null
    }
  | {
      type: 'host_action'
      action: 'kick' | 'transfer_host'
      targetPeerId: string
    }
  | { type: 'ready_check_start' }
  | { type: 'ready_check_ack'; readyCheckId: string; ready: boolean }
  | { type: 'poll_create'; question: string; options: string[] }
  | { type: 'poll_vote'; pollId: string; optionIndex: number }
  | { type: 'poll_close'; pollId: string }
  | {
      type: 'chat'
      kind: 'chat' | 'stamp'
      text: string
      stampTag?: ExposureTag
      videoTimeSec?: number
    }
  | { type: 'stamp_reaction'; markId: string }
  | { type: 'telemetry'; driftMs: number }

export type ServerToClientEvent =
  | {
      type: 'hello'
      serverNowMs: number
      selfPeerId: string
      isHost: boolean
      room: PartyRoomState
      peers: PartyPeer[]
      messages: PartyMessage[]
      sceneMarks: ExposureMark[]
    }
  | { type: 'time_sync_ack'; clientSentMs: number; serverNowMs: number }
  | { type: 'state_sync'; room: PartyRoomState; actorPeerId?: string; reason?: string }
  | { type: 'presence'; peers: PartyPeer[]; hostPeerId: string }
  | { type: 'chat'; message: PartyMessage; mark?: ExposureMark | null }
  | { type: 'stamp_reaction'; markId: string; reactions: number }
  | { type: 'poll_update'; poll: PartyPoll | null }
  | { type: 'ready_check'; readyCheckId: string | null; peers: PartyPeer[] }
  | { type: 'kicked'; reason: string }
  | { type: 'error'; message: string }

export function sanitizeText(input: unknown, maxLen: number): string {
  return String(input ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen)
}

export function isValidRoomId(roomId: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{3,31}$/i.test(roomId)
}

export function generateRoomId(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789'
  const bytes = new Uint8Array(8)
  crypto.getRandomValues(bytes)
  let code = ''
  for (let i = 0; i < bytes.length; i++) {
    code += alphabet[bytes[i] % alphabet.length]
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`
}
