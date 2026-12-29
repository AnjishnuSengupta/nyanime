import type { MetadataRoute } from 'next'

export const dynamic = 'force-static'

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.nyanime.qd.je').replace(/\/+$/, '')

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: ['/', '/anime/', '/watch/', '/browse', '/schedule', '/party', '/faq'],
        disallow: [
          '/api/',
          '/stream',
          '/aniwatch',
          '/party-api/',
          '/cli-login',
          '/profile',
          '/settings',
          '/library',
          '/notifications',
          '/forgot-password',
          '/reset-password',
          '/verify-email',
        ],
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  }
}
