'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  getOrCreatePeerId,
  getWatchPartyWsBase,
  loadHostToken,
} from '@/lib/party/client'
import type {
  ClientToServerEvent,
  ExposureMark,
  ExposureTag,
  PartyAudio,
  PartyControlMode,
  PartyMessage,
  PartyPeer,
  PartyPoll,
  PartyRoomState,
  ServerToClientEvent,
} from '@/lib/party/protocol'
import { recordClockSample, type ClockSample } from '@/lib/party/sync-engine'

export interface UseWatchPartyOptions {
  roomId: string
  name: string
  avatarId: number
  enabled?: boolean
  onStateSync?: (room: PartyRoomState, reason?: string, actorPeerId?: string) => void
}

export function useWatchParty({
  roomId,
  name,
  avatarId,
  enabled = true,
  onStateSync,
}: UseWatchPartyOptions) {
  const wsRef = useRef<WebSocket | null>(null)
  const onStateSyncRef = useRef(onStateSync)
  onStateSyncRef.current = onStateSync

  const clockSamplesRef = useRef<ClockSample[]>([])
  const clockOffsetRef = useRef(0)
  const lastTelemetryRef = useRef(0)
  const kickedRef = useRef(false)

  const [connected, setConnected] = useState(false)
  const [connecting, setConnecting] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [kickedReason, setKickedReason] = useState<string | null>(null)
  const [selfPeerId, setSelfPeerId] = useState<string>('')
  const [isHost, setIsHost] = useState(false)
  const [room, setRoom] = useState<PartyRoomState | null>(null)
  const [peers, setPeers] = useState<PartyPeer[]>([])
  const [messages, setMessages] = useState<PartyMessage[]>([])
  const [sceneMarks, setSceneMarks] = useState<ExposureMark[]>([])
  const [activePoll, setActivePoll] = useState<PartyPoll | null>(null)
  const [readyCheckId, setReadyCheckId] = useState<string | null>(null)
  const [clockOffsetMs, setClockOffsetMs] = useState(0)

  const sendEvent = useCallback((evt: ClientToServerEvent) => {
    const ws = wsRef.current
    if (!ws || ws.readyState !== WebSocket.OPEN) return false
    ws.send(JSON.stringify(evt))
    return true
  }, [])

  useEffect(() => {
    if (!enabled || !roomId) return

    let unmounted = false
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let pingTimer: ReturnType<typeof setInterval> | null = null
    let syncTimers: Array<ReturnType<typeof setTimeout>> = []
    let attempt = 0
    kickedRef.current = false

    const connect = () => {
      if (unmounted || kickedRef.current) return
      setConnecting(true)

      const peerId = getOrCreatePeerId()
      setSelfPeerId(peerId)
      const hostToken = loadHostToken(roomId)
      const qs = new URLSearchParams({
        peerId,
        name: name || 'Animator',
        avatarId: String(avatarId || 0),
      })
      if (hostToken) qs.set('hostToken', hostToken)

      const wsBase = getWatchPartyWsBase()
      const ws = new WebSocket(`${wsBase}/rooms/${encodeURIComponent(roomId)}/ws?${qs.toString()}`)
      wsRef.current = ws

      ws.onopen = () => {
        if (unmounted) {
          ws.close()
          return
        }
        attempt = 0
        setConnected(true)
        setConnecting(false)
        setError(null)

        // Calibrate server-client clock skew across 3 lightweight pings
        const fireTimeSync = () => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'time_sync', clientSentMs: Date.now() } satisfies ClientToServerEvent))
          }
        }
        fireTimeSync()
        syncTimers = [setTimeout(fireTimeSync, 1400), setTimeout(fireTimeSync, 3800)]

        // Plain 'ping' is answered by DO setWebSocketAutoResponse without waking from hibernation
        pingTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) ws.send('ping')
        }, 25_000)
      }

      ws.onmessage = (msgEvt) => {
        if (typeof msgEvt.data !== 'string' || msgEvt.data === 'pong') return
        let payload: ServerToClientEvent
        try {
          payload = JSON.parse(msgEvt.data) as ServerToClientEvent
        } catch {
          return
        }

        switch (payload.type) {
          case 'hello': {
            const rcv = Date.now()
            clockOffsetRef.current = Math.round(payload.serverNowMs - rcv)
            setClockOffsetMs(clockOffsetRef.current)
            setSelfPeerId(payload.selfPeerId)
            setIsHost(payload.isHost)
            setRoom(payload.room)
            setPeers(payload.peers)
            setMessages(payload.messages)
            setSceneMarks(payload.sceneMarks)
            setActivePoll(payload.room.activePoll)
            setReadyCheckId(payload.room.readyCheckId)
            onStateSyncRef.current?.(payload.room, 'hello', payload.selfPeerId)
            break
          }
          case 'time_sync_ack': {
            const res = recordClockSample(
              clockSamplesRef.current,
              payload.clientSentMs,
              payload.serverNowMs,
              Date.now()
            )
            clockSamplesRef.current = res.samples
            clockOffsetRef.current = res.offsetMs
            setClockOffsetMs(res.offsetMs)
            break
          }
          case 'state_sync': {
            setRoom(payload.room)
            setIsHost(payload.room.hostPeerId === getOrCreatePeerId())
            setActivePoll(payload.room.activePoll)
            setReadyCheckId(payload.room.readyCheckId)
            onStateSyncRef.current?.(payload.room, payload.reason, payload.actorPeerId)
            break
          }
          case 'presence': {
            setPeers(payload.peers)
            setIsHost(payload.hostPeerId === getOrCreatePeerId())
            break
          }
          case 'chat': {
            setMessages((prev) => [...prev.slice(-79), payload.message])
            if (payload.mark) {
              setSceneMarks((prev) => {
                const next = [...prev.filter((m) => m.id !== payload.mark!.id), payload.mark!]
                return next.sort((a, b) => a.videoTimeSec - b.videoTimeSec || a.createdAtMs - b.createdAtMs)
              })
            }
            break
          }
          case 'stamp_reaction': {
            setSceneMarks((prev) =>
              prev.map((m) => (m.id === payload.markId ? { ...m, reactions: payload.reactions } : m))
            )
            break
          }
          case 'poll_update': {
            setActivePoll(payload.poll)
            break
          }
          case 'ready_check': {
            setReadyCheckId(payload.readyCheckId)
            setPeers(payload.peers)
            break
          }
          case 'kicked': {
            kickedRef.current = true
            setKickedReason(payload.reason || 'Removed from room')
            setConnected(false)
            setConnecting(false)
            break
          }
          case 'error': {
            setError(payload.message)
            break
          }
        }
      }

      ws.onclose = (closeEvt) => {
        if (pingTimer) clearInterval(pingTimer)
        syncTimers.forEach(clearTimeout)
        syncTimers = []
        setConnected(false)
        setConnecting(false)

        if (unmounted || kickedRef.current || closeEvt.code === 4003) return
        if (closeEvt.code === 4000) return

        const delayMs = Math.min(8000, 1000 * Math.pow(2, attempt))
        attempt += 1
        setError('Reconnecting to screening room...')
        reconnectTimer = setTimeout(connect, delayMs)
      }

      ws.onerror = () => {
        setError('Unable to reach screening room server')
      }
    }

    connect()

    return () => {
      unmounted = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      if (pingTimer) clearInterval(pingTimer)
      syncTimers.forEach(clearTimeout)
      if (wsRef.current) {
        try {
          wsRef.current.close(1000, 'Leaving room')
        } catch {
          // ignore
        }
        wsRef.current = null
      }
    }
  }, [enabled, roomId, name, avatarId])

  const sendControl = useCallback(
    (
      action: 'play' | 'pause' | 'seek' | 'rate' | 'episode' | 'audio' | 'skip_intro',
      opts: {
        basePositionSec: number
        playbackRate?: number
        episode?: number
        audio?: PartyAudio
      }
    ) => {
      return sendEvent({
        type: 'playback_control',
        action,
        basePositionSec: opts.basePositionSec,
        playbackRate: opts.playbackRate,
        episode: opts.episode,
        audio: opts.audio,
      })
    },
    [sendEvent]
  )

  const sendChat = useCallback(
    (text: string) => sendEvent({ type: 'chat', kind: 'chat', text }),
    [sendEvent]
  )

  const sendExposureStamp = useCallback(
    (text: string, stampTag: ExposureTag, videoTimeSec: number) =>
      sendEvent({ type: 'chat', kind: 'stamp', text, stampTag, videoTimeSec }),
    [sendEvent]
  )

  const reactToStamp = useCallback(
    (markId: string) => sendEvent({ type: 'stamp_reaction', markId }),
    [sendEvent]
  )

  const startReadyCheck = useCallback(() => sendEvent({ type: 'ready_check_start' }), [sendEvent])

  const ackReadyCheck = useCallback(
    (ready: boolean) => {
      if (!readyCheckId) return false
      return sendEvent({ type: 'ready_check_ack', readyCheckId, ready })
    },
    [readyCheckId, sendEvent]
  )

  const createPoll = useCallback(
    (question: string, options: string[]) => sendEvent({ type: 'poll_create', question, options }),
    [sendEvent]
  )

  const votePoll = useCallback(
    (pollId: string, optionIndex: number) => sendEvent({ type: 'poll_vote', pollId, optionIndex }),
    [sendEvent]
  )

  const closePoll = useCallback(
    (pollId: string) => sendEvent({ type: 'poll_close', pollId }),
    [sendEvent]
  )

  const updateSettings = useCallback(
    (settings: { controlMode?: PartyControlMode; isPublic?: boolean; scheduledStartMs?: number | null }) =>
      sendEvent({ type: 'room_settings', ...settings }),
    [sendEvent]
  )

  const kickPeer = useCallback(
    (targetPeerId: string) => sendEvent({ type: 'host_action', action: 'kick', targetPeerId }),
    [sendEvent]
  )

  const transferHost = useCallback(
    (targetPeerId: string) => sendEvent({ type: 'host_action', action: 'transfer_host', targetPeerId }),
    [sendEvent]
  )

  const reportDrift = useCallback(
    (driftSec: number) => {
      const now = Date.now()
      if (now - lastTelemetryRef.current < 10_000) return
      lastTelemetryRef.current = now
      sendEvent({ type: 'telemetry', driftMs: Math.round(driftSec * 1000) })
    },
    [sendEvent]
  )

  const canControl = Boolean(isHost || room?.controlMode === 'open')

  return {
    connected,
    connecting,
    error,
    kickedReason,
    selfPeerId,
    isHost,
    canControl,
    room,
    peers,
    messages,
    sceneMarks,
    activePoll,
    readyCheckId,
    clockOffsetMs,
    sendControl,
    sendChat,
    sendExposureStamp,
    reactToStamp,
    startReadyCheck,
    ackReadyCheck,
    createPoll,
    votePoll,
    closePoll,
    updateSettings,
    kickPeer,
    transferHost,
    reportDrift,
  }
}
