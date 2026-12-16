import Image from 'next/image'
import Link from 'next/link'
import type { Media, Relation } from '@/lib/types'
import { displayTitle, formatLabel } from '@/lib/format'
import { PosterCard } from '@/components/anime/poster-card'
import { SectionHeading } from '@/components/cel/motifs'

const LABELS: Record<string, string> = {
  PREQUEL: 'Prequel',
  SEQUEL: 'Sequel',
  PARENT: 'Parent',
  SIDE_STORY: 'Side story',
  SPIN_OFF: 'Spin-off',
  ALTERNATIVE: 'Alternative',
  SUMMARY: 'Summary',
  ADAPTATION: 'Adaptation',
  OTHER: 'Other',
  COMPILATION: 'Compilation',
}

export function Relations({ relations, recommendations }: { relations: Relation[]; recommendations: Media[] }) {
  const anime = relations
    .filter((r) => r.node.type === 'ANIME' && r.relationType !== 'CHARACTER')
    .sort((a, b) => (a.node.seasonYear ?? 9999) - (b.node.seasonYear ?? 9999))

  return (
    <div className="flex flex-col gap-16">
      {anime.length ? (
        <div className="flex flex-col gap-6">
          <SectionHeading eyebrow="Timeline" title="Related" />
          <div className="relative">
            <span aria-hidden className="absolute inset-x-0 top-[4.5rem] h-px bg-rule" />
            <ol className="rail -mx-4 gap-6 px-4 md:mx-0 md:px-0">
              {anime.map((r) => (
                <li key={r.node.id} className="relative w-36 shrink-0">
                  <Link href={`/anime/${r.node.id}`} prefetch={false} className="press group flex flex-col gap-2">
                    <span className="relative mx-auto aspect-[2/3] w-24 overflow-hidden rounded-md border border-rule bg-ink-1 transition-transform duration-[220ms] group-hover:-translate-y-1">
                      {r.node.coverImage.large ? (
                        <Image src={r.node.coverImage.large} alt="" fill sizes="96px" className="object-cover" />
                      ) : null}
                    </span>
                    <span className="mx-auto size-2 rounded-full bg-blueline" aria-hidden />
                    <span className="text-center font-condensed text-sm uppercase tracking-wide text-blueline">
                      {LABELS[r.relationType] ?? r.relationType}
                    </span>
                    <span className="line-clamp-2 text-center text-sm text-paper">{displayTitle(r.node.title)}</span>
                    <span className="text-center text-sm text-graphite tabular">
                      {[formatLabel(r.node.format), r.node.seasonYear].filter(Boolean).join(' · ')}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </div>
        </div>
      ) : null}

      {recommendations.length ? (
        <div className="flex flex-col gap-6">
          <SectionHeading eyebrow="If you liked this" title="Recommended" />
          <ul className="rail -mx-4 gap-4 px-4 md:mx-0 md:px-0">
            {recommendations.map((m) => (
              <li key={m.id} className="w-36 shrink-0 md:w-44">
                <PosterCard media={m} sizes="176px" />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
