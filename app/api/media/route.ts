import { NextRequest, NextResponse } from 'next/server'
import { IS_WORKERD, discardProxyResponse, proxyRequest } from '@/lib/streaming/net'
import { UnsafeUrlError, assertSafeExternalUrl } from '@/lib/streaming/ssrf-guard'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ALLOWED_MEDIA_HOSTS = new Set([
  's4.anilist.co',
  'cdn.myanimelist.net',
  'media.kitsu.app',
  'media.kitsu.io',
  'artworks.thetvdb.com',
  'img1.ak.crunchyroll.com',
])

export async function GET(req: NextRequest) {
  const src = req.nextUrl.searchParams.get('src')
  if (!src) {
    return NextResponse.json({ error: 'Missing src parameter' }, { status: 400 })
  }

  try {
    const target = await assertSafeExternalUrl(src)
    if (!ALLOWED_MEDIA_HOSTS.has(target.hostname.toLowerCase())) {
      return NextResponse.json({ error: 'Host not permitted for media proxy' }, { status: 403 })
    }

    const upstream = await proxyRequest(
      target.toString(),
      {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/137.0.0.0 Safari/537.36',
        Accept: 'image/avif,image/webp,image/*,*/*;q=0.8',
      },
      10,
      { rawWebBody: IS_WORKERD, cacheTtlSeconds: 86400 }
    )

    if (!upstream.ok) {
      discardProxyResponse(upstream)
      return NextResponse.json({ error: 'Upstream image failed' }, { status: upstream.status })
    }

    const webStream =
      upstream.webBody ??
      new ReadableStream<Uint8Array>({
        start(controller) {
          const onAbort = () => upstream.stream.destroy()
          req.signal.addEventListener('abort', onAbort, { once: true })
          upstream.stream.on('data', (chunk: Buffer) => {
            try {
              controller.enqueue(new Uint8Array(chunk))
            } catch {
              upstream.stream.destroy()
            }
          })
          upstream.stream.on('end', () => {
            req.signal.removeEventListener('abort', onAbort)
            try {
              controller.close()
            } catch {
              // ignore
            }
          })
          upstream.stream.on('error', (err) => {
            req.signal.removeEventListener('abort', onAbort)
            try {
              controller.error(err)
            } catch {
              // ignore
            }
          })
        },
        cancel() {
          upstream.stream.destroy()
        },
      })

    return new NextResponse(webStream, {
      status: 200,
      headers: {
        'Content-Type': upstream.contentType || 'image/jpeg',
        'Cache-Control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800',
        'Cross-Origin-Resource-Policy': 'cross-origin',
      },
    })
  } catch (err) {
    if (err instanceof UnsafeUrlError) {
      return NextResponse.json({ error: err.message }, { status: err.statusCode })
    }
    return NextResponse.json({ error: 'Media proxy error' }, { status: 502 })
  }
}
