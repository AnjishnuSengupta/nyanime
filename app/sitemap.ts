import type { MetadataRoute } from 'next'

export const dynamic = 'force-static'

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.nyanime.qd.je').replace(/\/+$/, '')

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date()
  return [
    { url: `${SITE_URL}/`, lastModified },
    { url: `${SITE_URL}/browse`, lastModified },
    { url: `${SITE_URL}/schedule`, lastModified },
    { url: `${SITE_URL}/party`, lastModified },
    { url: `${SITE_URL}/faq`, lastModified },
    { url: `${SITE_URL}/privacy`, lastModified },
    { url: `${SITE_URL}/terms`, lastModified },
  ]
}
