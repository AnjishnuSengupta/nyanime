import type { Metadata } from 'next'
import Link from 'next/link'
import { PageTransition } from '@/components/shell/page-transition'
import { PegHoles } from '@/components/cel/motifs'

export const metadata: Metadata = { title: 'FAQ' }

const ITEMS = [
  {
    q: 'Where does NyAnime get metadata and airing schedules?',
    a: 'All titles, synopses, episode counts, character credits, and airing timestamps come live from the AniList GraphQL API.',
  },
  {
    q: 'Why is the design styled like a light table?',
    a: 'Traditional anime is painted onto clear acetate cels aligned on registration pegs over a backlit drawing table and tracked on exposure sheets.',
  },
  {
    q: 'How is my library and watch progress saved?',
    a: 'Your binder lists, favorites order, comments, and episode progress are stored locally in your browser so everything responds instantly.',
  },
  {
    q: 'Can I switch between dark and light themes?',
    a: 'Yes. Open Profile and toggle Light table on/off to switch between the unlit sumi ink desk and the lit paper surface.',
  },
]

export default function FaqPage() {
  return (
    <PageTransition>
      <div className="mx-auto flex max-w-3xl flex-col gap-8 px-4 pt-24 md:px-8 lg:pt-28">
        <header className="flex flex-col gap-1">
          <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Notes</p>
          <h1 className="font-expanded text-3xl font-extrabold md:text-5xl">Frequently asked</h1>
        </header>
        <dl className="relative flex flex-col divide-y divide-rule rounded-xl border border-rule bg-ink-1 px-6 pt-8">
          <PegHoles className="absolute left-1/2 top-4 -translate-x-1/2" />
          {ITEMS.map((item) => (
            <div key={item.q} className="flex flex-col gap-2 py-5">
              <dt className="font-display text-lg font-bold text-paper">{item.q}</dt>
              <dd className="text-base leading-relaxed text-graphite">{item.a}</dd>
            </div>
          ))}
        </dl>
        <Link href="/" className="w-fit text-sm text-blueline hover:underline">
          Back to Home
        </Link>
      </div>
    </PageTransition>
  )
}
