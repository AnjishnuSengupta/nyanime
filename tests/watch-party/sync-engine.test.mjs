import test from 'node:test'
import assert from 'node:assert/strict'
import {
  computeTargetPlaybackTime,
  decideSyncAction,
  formatDriftStatus,
  recordClockSample,
} from '../../lib/party/sync-engine.ts'
import {
  generateRoomId,
  isValidRoomId,
  sanitizeText,
} from '../../lib/party/protocol.ts'

test('recordClockSample picks lowest-RTT estimate against jitter spike', () => {
  let state = { samples: [], offsetMs: 0 }
  state = recordClockSample(state.samples, 1000, 1520, 1040) // RTT 40, midpoint 1020, offset +500
  state = recordClockSample(state.samples, 2000, 2900, 2800) // RTT 800 spike, midpoint 2400, offset +500
  state = recordClockSample(state.samples, 3000, 3525, 3050) // RTT 50, midpoint 3025, offset +500
  assert.equal(state.offsetMs, 500)
})

test('computeTargetPlaybackTime advances cleanly when playing and freezes when paused or scheduled', () => {
  const paused = computeTargetPlaybackTime(
    {
      isPlaying: false,
      basePositionSec: 42.5,
      updatedAtMs: 1000,
      playbackRate: 1.5,
      scheduledStartMs: null,
    },
    11_000,
    0
  )
  assert.equal(paused, 42.5)

  const scheduled = computeTargetPlaybackTime(
    {
      isPlaying: true,
      basePositionSec: 0,
      updatedAtMs: 1000,
      playbackRate: 1,
      scheduledStartMs: 20_000,
    },
    10_000,
    0
  )
  assert.equal(scheduled, 0)

  const playing = computeTargetPlaybackTime(
    {
      isPlaying: true,
      basePositionSec: 10,
      updatedAtMs: 1000,
      playbackRate: 1.5,
      scheduledStartMs: null,
    },
    5000,
    0
  )
  assert.equal(playing, 16)
})

test('decideSyncAction uses thresholded none / rate catch-up / hard seek', () => {
  const room = {
    isPlaying: true,
    basePositionSec: 100,
    updatedAtMs: 10_000,
    playbackRate: 1,
    scheduledStartMs: null,
  }

  // Within ±0.45s -> no disruption
  const inSync = decideSyncAction(100.3, true, 1, room, 10_000, 0, 1400)
  assert.equal(inSync.kind, 'none')

  // Behind by 1.0s -> gentle 1.05x speed-up
  const catchUp = decideSyncAction(99.0, true, 1, room, 10_000, 0, 1400)
  assert.equal(catchUp.kind, 'rate')
  assert.equal(catchUp.targetRate, 1.05)

  // Ahead by 1.0s -> gentle 0.95x slow-down
  const slowDown = decideSyncAction(101.0, true, 1, room, 10_000, 0, 1400)
  assert.equal(slowDown.kind, 'rate')
  assert.equal(slowDown.targetRate, 0.95)

  // Off by > 1.8s -> hard seek
  const farDrift = decideSyncAction(85.0, true, 1, room, 10_000, 0, 1400)
  assert.equal(farDrift.kind, 'seek')
  assert.equal(farDrift.targetTimeSec, 100)

  // Room paused while local playing -> pause
  const pausedRoom = { ...room, isPlaying: false }
  const pauseCmd = decideSyncAction(100.1, true, 1, pausedRoom, 10_000, 0, 1400)
  assert.equal(pauseCmd.kind, 'pause')
})

test('protocol sanitization and room ID validation block traversal and control chars', () => {
  assert.equal(sanitizeText('  Hello\u0000\nWorld  ', 20), 'Hello World')
  assert.equal(sanitizeText('abcdef', 3), 'abc')
  assert.equal(isValidRoomId('a7k2-9m3p'), true)
  assert.equal(isValidRoomId('../admin'), false)
  assert.equal(isValidRoomId('ab'), false)

  const id = generateRoomId()
  assert.match(id, /^[a-z0-9]{4}-[a-z0-9]{4}$/)
  assert.equal(formatDriftStatus(0.12, true, 'none'), 'Synced ±0.12s')
})
