import type { Metadata } from 'next'
import Link from 'next/link'
import { PageTransition } from '@/components/shell/page-transition'

export const metadata: Metadata = { title: 'Terms' }

export default function TermsPage() {
  return (
    <PageTransition>
      <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 pt-24 md:px-8 lg:pt-28">
        <header className="flex flex-col gap-1">
          <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Legal</p>
          <h1 className="font-expanded text-3xl font-extrabold md:text-5xl">Terms of use</h1>
        </header>
        <div className="flex flex-col gap-4 rounded-xl border border-rule bg-ink-1 p-6 text-base leading-relaxed text-paper/85">
          <p>NyAnime is an open-source anime catalog, schedule, and light-table player interface built around public AniList metadata.</p>
          <p>All metadata, artwork, and character details belong to their respective studios, publishers, and AniList contributors.</p>
        </div>
        <Link href="/" className="w-fit text-sm text-blueline hover:underline">
          Back to Home
        </Link>
      </div>
    </PageTransition>
  )
}
