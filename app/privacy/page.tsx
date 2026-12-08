import type { Metadata } from 'next'
import Link from 'next/link'
import { PageTransition } from '@/components/shell/page-transition'

export const metadata: Metadata = { title: 'Privacy' }

export default function PrivacyPage() {
  return (
    <PageTransition>
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 pt-24 md:px-8 lg:pt-28">
        <header className="flex flex-col gap-1">
          <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Legal</p>
          <h1 className="font-expanded text-3xl font-extrabold md:text-5xl">Privacy</h1>
        </header>
        <div className="flex flex-col gap-4 rounded-xl border border-rule bg-ink-1 p-6 text-base leading-relaxed text-paper/85">
          <p>Your library, watch progress, theme preference, and comments stay in your browser local storage on this device.</p>
          <p>Search queries and anime metadata requests are sent directly to the AniList public GraphQL endpoint.</p>
        </div>
        <Link href="/" className="w-fit text-sm text-blueline hover:underline">
          Back to Home
        </Link>
      </div>
    </PageTransition>
  )
}
