import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import fs from 'node:fs'
import { execSync, spawn } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire('/home/anjishnu/.npm/_npx/9833c18b2d85bc59/node_modules/playwright/index.js')
const { chromium } = require('/home/anjishnu/.npm/_npx/9833c18b2d85bc59/node_modules/playwright')

const CHROME_BIN =
  '/home/anjishnu/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux64/chrome-headless-shell'
const DO_PORT = 8787
const NEXT_PORT = 3100
const MEDIA_PORT = 3199

async function waitForUrl(url, timeoutMs = 25_000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url)
      if (r.ok || r.status === 204) return
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 350))
  }
  throw new Error(`Timed out waiting for ${url}`)
}

test('Watch Together multi-browser E2E: Lobby, Host/Guest Sync, Ready Check, Poll & Exposure Notes', async () => {
  // Generate a small deterministic 12s MP4 clip for real HTMLVideoElement playback testing
  const mp4Path = '/tmp/nyanime_party_fixture.mp4'
  execSync(
    `ffmpeg -y -f lavfi -i testsrc=duration=12:size=320x180:rate=15 -c:v libx264 -pix_fmt yuv420p -movflags +faststart ${mp4Path}`,
    { stdio: 'ignore' }
  )
  const mp4Buf = fs.readFileSync(mp4Path)

  const mediaServer = http.createServer((req, res) => {
    const range = req.headers.range
    if (range) {
      const m = range.match(/bytes=(\d+)-(\d*)/)
      const start = m ? Number(m[1]) : 0
      const end = m && m[2] ? Math.min(mp4Buf.length - 1, Number(m[2])) : mp4Buf.length - 1
      res.writeHead(206, {
        'Content-Type': 'video/mp4',
        'Content-Range': `bytes ${start}-${end}/${mp4Buf.length}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(end - start + 1),
        'Access-Control-Allow-Origin': '*',
      })
      res.end(mp4Buf.subarray(start, end + 1))
      return
    }
    res.writeHead(200, {
      'Content-Type': 'video/mp4',
      'Content-Length': String(mp4Buf.length),
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
    })
    res.end(mp4Buf)
  })
  await new Promise((res) => mediaServer.listen(MEDIA_PORT, '127.0.0.1', res))

  const doProc = spawn(
    'npx',
    [
      'wrangler',
      'dev',
      '-c',
      'workers/watch-party/wrangler.jsonc',
      '--port',
      String(DO_PORT),
      '--local',
      '--persist-to',
      '/tmp/nyanime_e2e_do_persist',
    ],
    { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] }
  )

  const nextProc = spawn('node', ['.next/standalone/server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, HOSTNAME: '127.0.0.1', PORT: String(NEXT_PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let browser
  try {
    await Promise.all([
      waitForUrl(`http://127.0.0.1:${DO_PORT}/health`, 30_000),
      waitForUrl(`http://127.0.0.1:${NEXT_PORT}/api/health`, 30_000),
    ])

    browser = await chromium.launch({
      headless: true,
      executablePath: CHROME_BIN,
    })

    const attachMocksAndGuards = async (page, label) => {
      const consoleErrors = []
      const serverErrors = []
      page.on('pageerror', (e) => consoleErrors.push(`[${label} pageerror] ${e.message}`))
      page.on('console', (msg) => {
        if (msg.type() === 'error') {
          const text = msg.text()
          if (!text.includes('ERR_ABORTED') && !text.includes('favicon') && !text.includes('@firebase/firestore')) {
            consoleErrors.push(`[${label} console.error] ${text}`)
          }
        }
      })
      page.on('response', (res) => {
        if (res.status() >= 500 && !res.url().includes('api/anime/')) {
          serverErrors.push(`[${label} ${res.status()}] ${res.url()}`)
        }
      })

      await page.route('**/api/search*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            anime: [
              {
                id: 21,
                kind: 'anime',
                title: 'ONE PIECE',
                native: 'ワンピース',
                cover: null,
                color: '#5b8cff',
                meta: 'TV · 1999 · 8.7 score',
                href: '/anime/21',
              },
            ],
            characters: [],
            studios: [],
          }),
        })
      })

      await page.route('**/api/anime/*/playback*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            sources: [
              {
                url: `http://127.0.0.1:${MEDIA_PORT}/fixture.mp4`,
                quality: 'Server 1',
                type: 'mp4',
                isM3U8: false,
                providerName: 'fixture',
              },
            ],
            tracks: [],
          }),
        })
      })

      await page.route('**/api/anime/*/skip-times*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ intro: { start: 1, end: 8 }, outro: null }),
        })
      })

      return { consoleErrors, serverErrors }
    }

    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const guestCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    const hostPage = await hostCtx.newPage()
    const guestPage = await guestCtx.newPage()

    const hostDiag = await attachMocksAndGuards(hostPage, 'HOST')
    const guestDiag = await attachMocksAndGuards(guestPage, 'GUEST')

    // Pre-seed guest name + bypass direct stream proxy rewrite so fixture.mp4 plays direct in headless browser
    await hostPage.addInitScript(() => {
      window.localStorage.setItem('nyanime.party.guestName', 'LuffyHost')
    })
    await guestPage.addInitScript(() => {
      window.localStorage.setItem('nyanime.party.guestName', 'ZoroGuest')
    })

    // Also route /stream?url=http://127.0.0.1:3199... directly to media server so SSRF guard allows localhost fixture cleanly
    const routeStreamFixture = async (page) => {
      await page.route(`**/stream?url=*127.0.0.1*`, async (route) => {
        const range = route.request().headers().range
        const res = await fetch(`http://127.0.0.1:${MEDIA_PORT}/fixture.mp4`, {
          headers: range ? { Range: range } : undefined,
        })
        const body = Buffer.from(await res.arrayBuffer())
        const headers = {}
        for (const [k, v] of res.headers.entries()) headers[k] = v
        await route.fulfill({ status: res.status, headers, body })
      })
    }
    await routeStreamFixture(hostPage)
    await routeStreamFixture(guestPage)

    // 1. Host opens /party lobby and creates a Public Screening Room
    await hostPage.goto(`http://127.0.0.1:${NEXT_PORT}/party`, { waitUntil: 'networkidle' })
    await hostPage.getByRole('button', { name: /Host Screening/i }).click()
    await hostPage.getByPlaceholder(/Search anime/i).fill('One Piece')
    await hostPage.getByRole('button', { name: /ONE PIECE/i }).first().click()
    await hostPage.getByRole('button', { name: /Launch Screening Room/i }).click()

    await hostPage.waitForURL(/\/party\/[a-z0-9-]+/i, { timeout: 15_000 })
    const roomUrl = hostPage.url()
    const roomId = roomUrl.split('/party/').pop()
    assert.ok(roomId && roomId.length >= 4)

    // 2. Guest checks public room appears in /party Lobby, then clicks into room
    await guestPage.goto(`http://127.0.0.1:${NEXT_PORT}/party`, { waitUntil: 'networkidle' })
    await guestPage.getByText('ONE PIECE').first().waitFor({ timeout: 10_000 })
    await guestPage.goto(roomUrl, { waitUntil: 'networkidle' })

    // Wait for both WebSockets + <video> readyState >= 1
    await hostPage.getByText(/Room · 2 watching/i).waitFor({ timeout: 10_000 })
    await guestPage.getByText(/Room · 2 watching/i).waitFor({ timeout: 10_000 })
    await hostPage.waitForFunction(() => {
      const v = document.querySelector('video')
      return Boolean(v && v.readyState >= 1)
    })
    await guestPage.waitForFunction(() => {
      const v = document.querySelector('video')
      return Boolean(v && v.readyState >= 1)
    })

    // 3. Test Animator Ready Check across Host & Guest
    await hostPage.getByRole('tab', { name: /Roster/i }).click()
    await hostPage.getByRole('button', { name: /Ready Check/i }).click()
    await guestPage.getByText(/Animator Ready Check/i).waitFor({ timeout: 5000 })
    await guestPage.getByRole('button', { name: /I'm Ready/i }).click()
    await hostPage.getByText(/2 \/ 2 synced on the peg bar/i).waitFor({ timeout: 5000 })

    // 4. Test Quick Poll launch & Guest vote
    await hostPage.getByRole('button', { name: /Quick Poll/i }).click()
    await hostPage.getByRole('button', { name: /Sub vs Dub/i }).click()
    await hostPage.getByRole('button', { name: /Launch Poll/i }).click()
    await guestPage.getByText(/Sub or Dub for this screening\?/i).waitFor({ timeout: 5000 })
    const guestDrawer = guestPage.getByLabel('Screening room controls and chat')
    await guestDrawer.getByRole('button', { name: /^Sub\b/i }).click()
    await hostPage.getByText(/100% \(1\)/).waitFor({ timeout: 5000 })

    // 5. Test Host Play + Seek propagates to Guest <video>
    await hostPage.evaluate(() => {
      const btn = document.querySelector('button[aria-label="Play"]')
      if (btn) btn.click()
    })
    await hostPage.waitForFunction(() => {
      const v = document.querySelector('video')
      return Boolean(v && !v.paused)
    })
    await guestPage.waitForFunction(() => {
      const v = document.querySelector('video')
      return Boolean(v && !v.paused)
    }, { timeout: 6000 })

    // Trigger Host seek via Skip Intro button (intro ends at 8s)
    const skipBtn = hostPage.getByRole('button', { name: /Skip Intro/i })
    if (await skipBtn.isVisible().catch(() => false)) {
      await skipBtn.click()
    } else {
      await hostPage.evaluate(() => {
        const slider = document.querySelector('input[aria-label="Seek"]')
        if (slider) {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
          setter.call(slider, '7')
          slider.dispatchEvent(new Event('change', { bubbles: true }))
        }
      })
    }

    await guestPage.waitForFunction(
      () => {
        const v = document.querySelector('video')
        return Boolean(v && v.currentTime >= 5.5)
      },
      { timeout: 6000 }
    )

    // 6. Test Exposure Notes (Timestamped Cel Note) + danmaku overlay + Host Pause sync
    await hostPage.getByRole('tab', { name: /Chat/i }).click()
    await hostPage.getByRole('button', { name: /Pin to frame/i }).click()
    await hostPage.getByLabel('Screening room message').fill('Peak animation frame!')
    await hostPage.getByRole('button', { name: /Send message/i }).click()

    await guestDrawer.getByText('Peak animation frame!').waitFor({ timeout: 5000 })
    await guestDrawer.getByRole('tab', { name: /Marks/i }).click()
    await guestDrawer.getByText('Peak animation frame!').waitFor({ timeout: 5000 })

    // 6b. Test 1-Tap Quick Reaction Bar + Timeline Seek Ticks + Light Table Frame Snap
    await hostPage.getByRole('button', { name: /Pin Hype Exposure Note at current timestamp/i }).click()
    await guestDrawer.getByText('Hype').first().waitFor({ timeout: 5000 })
    await hostPage.locator('span[title*="Hype"]').first().waitFor({ timeout: 5000 })

    const [download] = await Promise.all([
      hostPage.waitForEvent('download', { timeout: 5000 }),
      hostPage.getByRole('button', { name: /Snap Frame/i }).click(),
    ])
    assert.ok(download.suggestedFilename().endsWith('.png'), `Expected .png cel download, got ${download.suggestedFilename()}`)
    await hostPage.getByText(/Cel frame saved/i).waitFor({ timeout: 4000 })
    await hostPage.screenshot({ path: '/tmp/nyanime_qa_party.png', fullPage: false })

    // Verify Host Pause propagates cleanly to Guest
    await hostPage.evaluate(() => {
      const btn = document.querySelector('button[aria-label="Pause"]')
      if (btn) btn.click()
    })
    await guestPage.waitForFunction(
      () => {
        const v = document.querySelector('video')
        return Boolean(v && v.paused)
      },
      { timeout: 6000 }
    )

    // 7. Core site routes & new unique features (Home, Browse Mood Presets, Anime Binge Calculator, Watch page)
    await hostPage.goto(`http://127.0.0.1:${NEXT_PORT}/`, { waitUntil: 'domcontentloaded' })
    await hostPage.locator('header').waitFor({ timeout: 10_000 })
    const homeOverflow = await hostPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2
    )
    assert.equal(homeOverflow, false, 'Home page should have zero horizontal overflow')

    await hostPage.goto(`http://127.0.0.1:${NEXT_PORT}/browse`, { waitUntil: 'networkidle' })
    const cozyBtn = hostPage.getByRole('button', { name: /Cozy Night/i })
    await cozyBtn.waitFor({ timeout: 10_000 })
    await cozyBtn.click()
    await hostPage.waitForURL(/genre=Slice\+of\+Life|genre=Slice%20of%20Life/, { timeout: 8000 })
    assert.equal(await cozyBtn.getAttribute('aria-pressed'), 'true')
    await hostPage.screenshot({ path: '/tmp/nyanime_qa_browse.png', fullPage: false })
    await cozyBtn.click()
    await hostPage.waitForFunction(() => !window.location.search.includes('genre='), { timeout: 8000 })

    await hostPage.goto(`http://127.0.0.1:${NEXT_PORT}/anime/21`, { waitUntil: 'domcontentloaded' })
    await hostPage.locator('h1').waitFor({ timeout: 15_000 })
    const detailHeading = await hostPage.locator('h1').textContent()
    assert.ok(detailHeading && !detailHeading.toLowerCase().includes('untitled'), `Unexpected detail title: ${detailHeading}`)
    await hostPage.getByText(/Catch-up: ~|Binge: ~|Left: ~/).first().waitFor({ timeout: 10_000 })

    await hostPage.goto(`http://127.0.0.1:${NEXT_PORT}/anime/1535`, { waitUntil: 'domcontentloaded' })
    await hostPage.locator('h1').waitFor({ timeout: 15_000 })
    await hostPage.getByText(/Binge: ~|Left: ~/).first().waitFor({ timeout: 10_000 })
    await hostPage.screenshot({ path: '/tmp/nyanime_qa_detail.png', fullPage: false })

    await hostPage.goto(`http://127.0.0.1:${NEXT_PORT}/watch/21/1`, { waitUntil: 'domcontentloaded' })
    await hostPage.getByRole('button', { name: /Watch Party/i }).waitFor({ timeout: 10_000 })

    // 8. Mobile viewport overflow & layout check on Guest
    await guestPage.setViewportSize({ width: 390, height: 844 })
    const overflow = await guestPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 2
    )
    assert.equal(overflow, false, 'Mobile party room should have zero horizontal overflow')

    assert.deepEqual(hostDiag.consoleErrors, [], `Host console errors: ${hostDiag.consoleErrors.join('; ')}`)
    assert.deepEqual(guestDiag.consoleErrors, [], `Guest console errors: ${guestDiag.consoleErrors.join('; ')}`)
    assert.deepEqual(hostDiag.serverErrors, [], `Host 5xx: ${hostDiag.serverErrors.join('; ')}`)
    assert.deepEqual(guestDiag.serverErrors, [], `Guest 5xx: ${guestDiag.serverErrors.join('; ')}`)
  } finally {
    if (browser) await browser.close().catch(() => {})
    doProc.kill('SIGTERM')
    nextProc.kill('SIGTERM')
    mediaServer.close()
    await new Promise((r) => setTimeout(r, 400))
  }
})
