import type { Metadata, Viewport } from 'next'
import { Archivo, Zen_Kaku_Gothic_New } from 'next/font/google'
import { SiteHeader } from '@/components/shell/site-header'
import { BottomDock } from '@/components/shell/bottom-dock'
import { CommandPalette } from '@/components/shell/command-palette'
import { SmoothScroll } from '@/components/shell/smooth-scroll'
import { SiteFooter } from '@/components/shell/site-footer'
import { ThemeSync } from '@/components/shell/theme-sync'
import { ContextualPrompt } from '@/components/shell/contextual-prompt'
import { FirebaseSync } from '@/components/shell/firebase-sync'
import { EpisodeReleaseNotifier } from '@/components/shell/episode-release-notifier'
import { NetworkStatus } from '@/components/shell/network-status'
import { ShieldNoticeModal } from '@/components/shell/shield-notice'
import './globals.css'

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://www.nyanime.qd.je').replace(/\/+$/, '')

const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo', display: 'swap' })
const zenKaku = Zen_Kaku_Gothic_New({
  weight: ['400', '500', '700'],
  subsets: ['latin'],
  variable: '--font-zen',
  display: 'swap',
  preload: false,
})

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: { default: 'NyAnime: anime on the light table', template: '%s · NyAnime' },
  description: 'Ad-free anime streaming with a light-table design. Trending, airing schedules and every episode in one place.',
  manifest: '/manifest.webmanifest',
  openGraph: {
    type: 'website',
    url: SITE_URL,
    siteName: 'NyAnime',
    title: 'NyAnime: anime on the light table',
    description: 'Ad-free anime streaming with a light-table design. Trending, airing schedules and every episode in one place.',
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'NyAnime' }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'NyAnime: anime on the light table',
    description: 'Ad-free anime streaming with a light-table design.',
    images: ['/og-image.png'],
  },
  icons: {
    icon: [
      { url: '/icon-light-32x32.png', media: '(prefers-color-scheme: light)' },
      { url: '/icon-dark-32x32.png', media: '(prefers-color-scheme: dark)' },
      { url: '/icon.svg', type: 'image/svg+xml' },
    ],
    apple: '/apple-icon.png',
  },
}

export const viewport: Viewport = {
  colorScheme: 'dark light',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F1EFE9' },
    { media: '(prefers-color-scheme: dark)', color: '#0D1014' },
  ],
  viewportFit: 'cover',
  width: 'device-width',
  initialScale: 1,
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${archivo.variable} ${zenKaku.variable} bg-background`} suppressHydrationWarning>
      <head>
        <meta name="darkreader-lock" />
      </head>
      <body className="min-h-dvh antialiased" suppressHydrationWarning>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:rounded-md focus:bg-blueline focus:px-4 focus:py-2 focus:text-[var(--on-blueline)]"
        >
          Skip to content
        </a>
        <ThemeSync />
        <FirebaseSync />
        <EpisodeReleaseNotifier />
        <NetworkStatus />
        <SmoothScroll />
        <SiteHeader />
        <main id="main">{children}</main>
        <SiteFooter />
        <BottomDock />
        <ContextualPrompt />
        <ShieldNoticeModal />
        <CommandPalette />
      </body>
    </html>
  )
}
