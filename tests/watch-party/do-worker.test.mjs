import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'

const PORT = 8791
const BASE_HTTP = `http://127.0.0.1:${PORT}`
const BASE_WS = `ws://127.0.0.1:${PORT}`

async function waitForHealth(timeoutMs = 20_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_HTTP}/health`)
      if (res.ok) return
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 300))
  }
  throw new Error('wrangler dev watch-party server did not become healthy in time')
}

function connectWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const queue = []
    const waiters = []
    let closeInfo = null

    ws.addEventListener('message', (ev) => {
      const raw = typeof ev.data === 'string' ? ev.data : String(ev.data)
      const parsed = raw === 'pong' ? { type: 'pong' } : JSON.parse(raw)
      if (waiters.length > 0) {
        for (let i = 0; i < waiters.length; i++) {
          if (waiters[i].pred(parsed)) {
            const w = waiters.splice(i, 1)[0]
            clearTimeout(w.timer)
            w.resolve(parsed)
            return
          }
        }
      }
      queue.push(parsed)
    })

    ws.addEventListener('close', (ev) => {
      closeInfo = { code: ev.code, reason: ev.reason }
    })

    ws.addEventListener('open', () => {
      resolve({
        ws,
        nextMessage(pred, timeoutMs = 5000) {
          const idx = queue.findIndex(pred)
          if (idx >= 0) return Promise.resolve(queue.splice(idx, 1)[0])
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              rej(new Error('Timed out waiting for WebSocket message'))
            }, timeoutMs)
            waiters.push({ pred, resolve: res, timer })
          })
        },
        waitForClose(timeoutMs = 5000) {
          if (closeInfo) return Promise.resolve(closeInfo)
          return new Promise((res, rej) => {
            const timer = setTimeout(() => rej(new Error('Timed out waiting for close')), timeoutMs)
            ws.addEventListener(
              'close',
              (ev) => {
                clearTimeout(timer)
                res({ code: ev.code, reason: ev.reason })
              },
              { once: true }
            )
          })
        },
        close() {
          try {
            ws.close()
          } catch {}
        },
      })
    })

    ws.addEventListener('error', (err) => reject(err))
  })
}

test('WatchRoom & RoomDirectory Durable Objects full lifecycle + sync + rate limit', async () => {
  const proc = spawn(
    'npx',
    [
      'wrangler',
      'dev',
      '-c',
      'workers/watch-party/wrangler.jsonc',
      '--port',
      String(PORT),
      '--local',
      '--persist-to',
      '/tmp/nyanime_do_test_persist',
    ],
    {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  )

  let stderrBuf = ''
  proc.stderr.on('data', (d) => {
    stderrBuf += d.toString()
  })

  try {
    await waitForHealth(25_000)

    // 1. Create 1 public room + 1 private room
    const pubRes = await fetch(`${BASE_HTTP}/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'ONE PIECE',
        animeId: 21,
        malId: 21,
        episode: 1,
        totalEpisodes: 1122,
        audio: 'sub',
        poster: 'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx21.jpg',
        isPublic: true,
        controlMode: 'host',
        hostName: 'LuffyHost',
      }),
    })
    assert.equal(pubRes.status, 201, `Create public failed: ${stderrBuf}`)
    const pubData = await pubRes.json()
    assert.ok(pubData.room?.roomId)
    assert.ok(pubData.hostToken)

    const privRes = await fetch(`${BASE_HTTP}/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'Private Test Anime',
        animeId: 16498,
        episode: 3,
        isPublic: false,
        hostName: 'SecretHost',
      }),
    })
    assert.equal(privRes.status, 201)
    const privData = await privRes.json()

    // 2. Public directory returns public room only with edge cache header
    const dirRes = await fetch(`${BASE_HTTP}/rooms`)
    assert.equal(dirRes.status, 200)
    assert.match(dirRes.headers.get('cache-control') || '', /s-maxage=15/)
    const dirJson = await dirRes.json()
    assert.ok(dirJson.rooms.some((r) => r.roomId === pubData.room.roomId))
    assert.ok(!dirJson.rooms.some((r) => r.roomId === privData.room.roomId))

    // 3. Snapshot endpoint omits hostSecretHash/hostToken
    const snapRes = await fetch(`${BASE_HTTP}/rooms/${pubData.room.roomId}`)
    assert.equal(snapRes.status, 200)
    const snapText = await snapRes.text()
    assert.ok(!snapText.includes(pubData.hostToken))
    assert.ok(!snapText.includes('host_secret_hash'))

    // 4. Connect Host & Guest WebSockets
    const hostWs = await connectWs(
      `${BASE_WS}/rooms/${pubData.room.roomId}/ws?peerId=host-1&name=LuffyHost&avatarId=2&hostToken=${encodeURIComponent(pubData.hostToken)}`
    )
    const hostHello = await hostWs.nextMessage((m) => m.type === 'hello')
    assert.equal(hostHello.isHost, true)
    assert.equal(hostHello.selfPeerId, 'host-1')

    const guestWs = await connectWs(
      `${BASE_WS}/rooms/${pubData.room.roomId}/ws?peerId=guest-1&name=ZoroGuest&avatarId=4`
    )
    const guestHello = await guestWs.nextMessage((m) => m.type === 'hello')
    assert.equal(guestHello.isHost, false)
    assert.equal(guestHello.peers.length, 2)

    // 5. Auto-response hibernation ping -> pong & time_sync
    hostWs.ws.send('ping')
    const pong = await hostWs.nextMessage((m) => m.type === 'pong')
    assert.equal(pong.type, 'pong')

    guestWs.ws.send(JSON.stringify({ type: 'time_sync', clientSentMs: 12345 }))
    const syncAck = await guestWs.nextMessage((m) => m.type === 'time_sync_ack')
    assert.equal(syncAck.clientSentMs, 12345)
    assert.ok(typeof syncAck.serverNowMs === 'number')

    // 6. Unauthorized guest playback control is rejected in host mode
    guestWs.ws.send(
      JSON.stringify({ type: 'playback_control', action: 'play', basePositionSec: 99 })
    )
    const errMsg = await guestWs.nextMessage((m) => m.type === 'error')
    assert.match(errMsg.message, /Only the host/i)

    // 7. Host play + episode switch propagates cleanly
    hostWs.ws.send(
      JSON.stringify({ type: 'playback_control', action: 'play', basePositionSec: 45.5 })
    )
    const playSync = await guestWs.nextMessage((m) => m.type === 'state_sync' && m.reason === 'play')
    assert.equal(playSync.room.isPlaying, true)
    assert.equal(playSync.room.basePositionSec, 45.5)

    hostWs.ws.send(
      JSON.stringify({ type: 'playback_control', action: 'episode', basePositionSec: 0, episode: 2 })
    )
    const epSync = await guestWs.nextMessage((m) => m.type === 'state_sync' && m.reason === 'episode')
    assert.equal(epSync.room.episode, 2)

    // 8. Animator Ready Check
    hostWs.ws.send(JSON.stringify({ type: 'ready_check_start' }))
    const rcStart = await guestWs.nextMessage((m) => m.type === 'ready_check')
    assert.ok(rcStart.readyCheckId)
    guestWs.ws.send(
      JSON.stringify({ type: 'ready_check_ack', readyCheckId: rcStart.readyCheckId, ready: true })
    )
    const rcAck = await hostWs.nextMessage((m) => m.type === 'ready_check' && m.peers.every((p) => p.ready))
    assert.equal(rcAck.peers.filter((p) => p.ready).length, 2)

    // 9. Poll create + vote
    hostWs.ws.send(
      JSON.stringify({ type: 'poll_create', question: 'Sub or Dub?', options: ['Sub', 'Dub'] })
    )
    const pollMsg = await guestWs.nextMessage((m) => m.type === 'poll_update' && m.poll)
    assert.equal(pollMsg.poll.question, 'Sub or Dub?')
    guestWs.ws.send(
      JSON.stringify({ type: 'poll_vote', pollId: pollMsg.poll.id, optionIndex: 0 })
    )
    const voteMsg = await hostWs.nextMessage(
      (m) => m.type === 'poll_update' && m.poll?.votes['guest-1'] === 0
    )
    assert.equal(voteMsg.poll.votes['guest-1'], 0)

    // 10. Exposure Note stamp + reaction + rate limiter
    hostWs.ws.send(
      JSON.stringify({
        type: 'chat',
        kind: 'stamp',
        stampTag: 'peak',
        text: 'Epic opening!',
        videoTimeSec: 123.4,
      })
    )
    const stampEvt = await guestWs.nextMessage((m) => m.type === 'chat' && m.message.kind === 'stamp')
    assert.equal(stampEvt.mark.videoTimeSec, 123.4)

    guestWs.ws.send(JSON.stringify({ type: 'stamp_reaction', markId: stampEvt.mark.id }))
    const reactEvt = await hostWs.nextMessage((m) => m.type === 'stamp_reaction')
    assert.equal(reactEvt.reactions, 2)

    // Burst rate limit (>3 messages in 2s triggers warning)
    for (let i = 0; i < 4; i++) {
      guestWs.ws.send(JSON.stringify({ type: 'chat', kind: 'chat', text: `spam ${i}` }))
    }
    const rateErr = await guestWs.nextMessage((m) => m.type === 'error' && /Slow down/i.test(m.message))
    assert.match(rateErr.message, /Slow down/i)

    // 11. Host switches to Open Table -> Guest can pause -> Host kicks Guest
    hostWs.ws.send(JSON.stringify({ type: 'room_settings', controlMode: 'open' }))
    await guestWs.nextMessage((m) => m.type === 'state_sync' && m.room.controlMode === 'open')
    guestWs.ws.send(JSON.stringify({ type: 'playback_control', action: 'pause', basePositionSec: 50 }))
    const openPause = await hostWs.nextMessage((m) => m.type === 'state_sync' && m.reason === 'pause')
    assert.equal(openPause.room.isPlaying, false)

    hostWs.ws.send(JSON.stringify({ type: 'host_action', action: 'kick', targetPeerId: 'guest-1' }))
    const kicked = await guestWs.nextMessage((m) => m.type === 'kicked')
    assert.match(kicked.reason, /Removed/i)
    const closed = await guestWs.waitForClose()
    assert.equal(closed.code, 4003)

    hostWs.close()
    guestWs.close()
  } finally {
    proc.kill('SIGTERM')
    await new Promise((r) => setTimeout(r, 400))
  }
})
