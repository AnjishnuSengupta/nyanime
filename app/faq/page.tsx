import type { Metadata } from 'next'
import Link from 'next/link'
import { PageTransition } from '@/components/shell/page-transition'
import { PegHoles } from '@/components/cel/motifs'
import { JsonLd } from '@/components/seo/json-ld'

export const metadata: Metadata = {
  title: 'FAQ',
  description: 'Answers about NyAnime metadata providers, ad-free streaming, light-table design, themes, and cross-device watch history sync.',
  alternates: { canonical: '/faq' },
  openGraph: {
    title: 'FAQ · NyAnime',
    description: 'Answers about NyAnime metadata providers, ad-free streaming, light-table design, and cross-device sync.',
    url: '/faq',
  },
}

const ITEMS = [
  {
    q: 'Where does NyAnime get metadata and airing schedules?',
    a: 'All titles, synopses, episode counts, character credits, and airing timestamps come live from AniList with automatic failover across Kitsu, Shikimori, Ani.zip, and TVMaze.',
  },
  {
    q: 'Why is the design styled like a light table?',
    a: 'Traditional anime is painted onto clear acetate cels aligned on registration pegs over a backlit drawing table and tracked on exposure sheets.',
  },
  {
    q: 'How is my library and watch progress saved?',
    a: 'Your library lists, favorites order, comments, and episode progress are saved locally for instant response and optionally synced across devices and ny-cli when signed in.',
  },
  {
    q: 'Can I switch between dark and light themes?',
    a: 'Yes. Open Profile and toggle Light table on/off to switch between the unlit sumi ink desk and the lit paper surface.',
  },
  {
    q: 'Can I watch anime together with friends?',
    a: 'Yes. Open Watch Party to create or join a frame-synced screening room with live reactions and chat.',
  },
]

export default function FaqPage() {
  return (
    <PageTransition>
      <JsonLd
        id="ld-faq"
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: ITEMS.map((item) => ({
            '@type': 'Question',
            name: item.q,
            acceptedAnswer: {
              '@type': 'Answer',
              text: item.a,
            },
          })),
        }}
      />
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
