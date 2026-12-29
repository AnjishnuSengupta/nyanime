import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const stashRoot = path.join(root, '.pages-stash')
const outDir = path.join(root, 'out')

// Server-only and dynamic param routes excluded during pure static Cloudflare Pages export.
// Dynamic URLs (/anime/:id, /watch/:id/:ep, /watch/:id, /party/:roomId) are served by
// static shell pages (/anime/view.html, /watch/episode.html, /watch/redirect.html, /party/room.html)
// via native Cloudflare Pages _redirects (0 Worker invocations).
const STASH_PATHS = [
  'app/api',
  'app/stream',
  'app/random',
  'app/aniwatch',
  'app/anime/[id]',
  'app/watch/[id]',
  'app/party/[roomId]',
]

function restoreAll(moved) {
  for (let i = moved.length - 1; i >= 0; i--) {
    const { src, dest } = moved[i]
    if (fs.existsSync(dest)) {
      fs.mkdirSync(path.dirname(src), { recursive: true })
      fs.renameSync(dest, src)
    }
  }
  fs.rmSync(stashRoot, { recursive: true, force: true })
}

export function buildPagesStatic() {
  fs.rmSync(stashRoot, { recursive: true, force: true })
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.rmSync(path.join(root, '.next/types'), { recursive: true, force: true })
  fs.rmSync(path.join(root, '.next/dev/types'), { recursive: true, force: true })
  fs.mkdirSync(stashRoot, { recursive: true })

  const moved = []
  const onInterrupt = () => {
    restoreAll(moved)
    process.exit(130)
  }
  process.on('SIGINT', onInterrupt)
  process.on('SIGTERM', onInterrupt)

  try {
    for (const rel of STASH_PATHS) {
      const src = path.join(root, rel)
      if (!fs.existsSync(src)) continue
      const dest = path.join(stashRoot, rel)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.renameSync(src, dest)
      moved.push({ src, dest })
    }

    const res = spawnSync(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['next', 'build'],
      {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, CF_PAGES_STATIC: '1' },
      },
    )
    if (res.status !== 0) {
      throw new Error(`Static Next.js export failed with exit code ${res.status}`)
    }
    if (!fs.existsSync(path.join(outDir, 'index.html'))) {
      throw new Error('Static export completed but out/index.html is missing')
    }
  } finally {
    process.off('SIGINT', onInterrupt)
    process.off('SIGTERM', onInterrupt)
    restoreAll(moved)
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  buildPagesStatic()
}
