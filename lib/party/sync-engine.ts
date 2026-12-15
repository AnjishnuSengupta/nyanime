import { PARTY_LIMITS, type PartyRoomState } from './protocol'

export interface ClockSample {
  rttMs: number
  offsetMs: number
}

export type SyncAction =
  | { kind: 'none'; targetTimeSec: number; driftSec: number; targetRate: number }
  | { kind: 'play'; targetTimeSec: number; driftSec: number; targetRate: number }
  | { kind: 'pause'; targetTimeSec: number; driftSec: number; targetRate: number }
  | { kind: 'seek'; targetTimeSec: number; driftSec: number; targetRate: number }
  | { kind: 'rate'; targetTimeSec: number; driftSec: number; targetRate: number }

/**
 * Estimates clock offset (serverTime - clientTime) using RTT midpoint.
 * Positive offset means server clock is ahead of client clock.
 */
export function recordClockSample(
  samples: ClockSample[],
  clientSentMs: number,
  serverNowMs: number,
  clientRecvMs: number,
  maxSamples = 5
): { samples: ClockSample[]; offsetMs: number } {
  const rttMs = Math.max(0, clientRecvMs - clientSentMs)
  const midpointClientMs = clientSentMs + rttMs / 2
  const offsetMs = Math.round(serverNowMs - midpointClientMs)

  const next = [...samples, { rttMs, offsetMs }].slice(-maxSamples)
  // Pick the lowest-RTT samples so transient spikes don't skew clock sync
  const sortedByRtt = [...next].sort((a, b) => a.rttMs - b.rttMs)
  const bestHalf = sortedByRtt.slice(0, Math.max(1, Math.ceil(sortedByRtt.length / 2)))
  const avgOffset = Math.round(bestHalf.reduce((acc, s) => acc + s.offsetMs, 0) / bestHalf.length)
  return { samples: next, offsetMs: avgOffset }
}

/**
 * Computes the room's authoritative playback time (seconds) at client wall clock `nowMs`.
 */
export function computeTargetPlaybackTime(
  state: Pick<
    PartyRoomState,
    'isPlaying' | 'basePositionSec' | 'updatedAtMs' | 'playbackRate' | 'scheduledStartMs'
  >,
  nowMs: number,
  clockOffsetMs = 0
): number {
  const serverNow = nowMs + clockOffsetMs
  if (state.scheduledStartMs && serverNow < state.scheduledStartMs) {
    return Math.max(0, state.basePositionSec)
  }
  if (!state.isPlaying) {
    return Math.max(0, state.basePositionSec)
  }
  const elapsedSec = Math.max(0, (serverNow - state.updatedAtMs) / 1000)
  return Math.max(0, state.basePositionSec + elapsedSec * (state.playbackRate || 1))
}

/**
 * Decides the least-disruptive action to keep a viewer aligned with room state:
 * - |drift| < 0.45s: do nothing (prevents micro-stutters)
 * - 0.45s <= |drift| <= 1.8s: smooth playbackRate nudge (0.95x or 1.05x)
 * - |drift| > 1.8s: hard seek to targetTime
 */
export function decideSyncAction(
  localTimeSec: number,
  localPlaying: boolean,
  localRate: number,
  state: Pick<
    PartyRoomState,
    'isPlaying' | 'basePositionSec' | 'updatedAtMs' | 'playbackRate' | 'scheduledStartMs'
  >,
  nowMs: number,
  clockOffsetMs = 0,
  durationSec = 0
): SyncAction {
  const serverNow = nowMs + clockOffsetMs
  const waitingForSchedule = Boolean(state.scheduledStartMs && serverNow < state.scheduledStartMs)
  const effectiveRoomPlaying = state.isPlaying && !waitingForSchedule

  let targetTimeSec = computeTargetPlaybackTime(state, nowMs, clockOffsetMs)
  if (durationSec > 0) {
    targetTimeSec = Math.min(durationSec, targetTimeSec)
  }

  const baseRate = state.playbackRate || 1
  const driftSec = targetTimeSec - localTimeSec
  const absDrift = Math.abs(driftSec)

  if (!effectiveRoomPlaying) {
    if (absDrift > PARTY_LIMITS.DEFAULT_DRIFT_SOFT_SEC) {
      return { kind: 'seek', targetTimeSec, driftSec, targetRate: baseRate }
    }
    if (localPlaying) {
      return { kind: 'pause', targetTimeSec, driftSec, targetRate: baseRate }
    }
    if (Math.abs(localRate - baseRate) > 0.01) {
      return { kind: 'rate', targetTimeSec, driftSec, targetRate: baseRate }
    }
    return { kind: 'none', targetTimeSec, driftSec, targetRate: baseRate }
  }

  if (!localPlaying) {
    return {
      kind: absDrift > PARTY_LIMITS.DEFAULT_DRIFT_HARD_SEC ? 'seek' : 'play',
      targetTimeSec,
      driftSec,
      targetRate: baseRate,
    }
  }

  if (absDrift > PARTY_LIMITS.DEFAULT_DRIFT_HARD_SEC) {
    return { kind: 'seek', targetTimeSec, driftSec, targetRate: baseRate }
  }

  if (absDrift >= PARTY_LIMITS.DEFAULT_DRIFT_SOFT_SEC) {
    // Target ahead -> speed up slightly; target behind -> slow down slightly
    const nudge = driftSec > 0 ? 1.05 : 0.95
    const nudgedRate = Number((baseRate * nudge).toFixed(2))
    if (Math.abs(localRate - nudgedRate) > 0.01) {
      return { kind: 'rate', targetTimeSec, driftSec, targetRate: nudgedRate }
    }
    return { kind: 'none', targetTimeSec, driftSec, targetRate: nudgedRate }
  }

  if (Math.abs(localRate - baseRate) > 0.01) {
    return { kind: 'rate', targetTimeSec, driftSec, targetRate: baseRate }
  }

  return { kind: 'none', targetTimeSec, driftSec, targetRate: baseRate }
}

export function formatDriftStatus(driftSec: number, isPlaying: boolean, actionKind: SyncAction['kind']): string {
  if (!isPlaying) return 'Paused in sync'
  if (actionKind === 'rate') return driftSec > 0 ? 'Catching up 1.05x' : 'Aligning 0.95x'
  if (Math.abs(driftSec) < PARTY_LIMITS.DEFAULT_DRIFT_SOFT_SEC) {
    return `Synced ±${Math.abs(driftSec).toFixed(2)}s`
  }
  return `Adjusting ${driftSec > 0 ? '+' : ''}${driftSec.toFixed(1)}s`
}
