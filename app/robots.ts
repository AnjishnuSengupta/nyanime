import type { MetadataRoute } from 'next'

export const dynamic = 'force-static'

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.nyanime.qd.je').replace(/\/+$/, '')

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/', '/stream', '/aniwatch', '/cli-login', '/profile', '/settings', '/forgot-password', '/reset-password'],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  }
}
