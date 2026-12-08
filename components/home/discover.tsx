'use client'

import Link from 'next/link'
import { useState } from 'react'
import { AnimatePresence, LayoutGroup, motion } from 'motion/react'
import { ArrowRight } from 'lucide-react'
import type { Media } from '@/lib/types'
import { PosterCard } from '@/components/anime/poster-card'
import { SectionHeading } from '@/components/cel/motifs'
import { cn } from '@/lib/utils'

type Tab = { key: string; label: string; items: Media[]; href: string }

export function Discover({ tabs }: { tabs: Tab[] }) {
  const [active, setActive] = useState(tabs[0].key)
  const tab = tabs.find((t) => t.key === active) ?? tabs[0]

  return (
    <section aria-labelledby="discover-title" className="flex flex-col gap-6">
      <SectionHeading
        id="discover-title"
        eyebrow="Discover"
        title="Pull a cel from the pile"
        action={
          <Link href={tab.href} className="hidden items-center gap-1 text-sm text-graphite hover:text-paper sm:flex">
            See all
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        }
      />

      <LayoutGroup id="discover">
        <div role="tablist" aria-label="Discover filter" className="rail -mx-4 gap-1 px-4 md:mx-0 md:px-0">
          <div className="flex shrink-0 gap-1 rounded-lg border border-rule bg-ink-1 p-1">
            {tabs.map((t) => {
              const selected = t.key === active
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls="discover-panel"
                  onClick={() => setActive(t.key)}
                  className={cn(
                    'press relative h-10 whitespace-nowrap rounded-md px-4 text-sm transition-colors',
                    selected ? 'text-ink-0' : 'text-graphite hover:text-paper',
                  )}
                >
                  {selected ? (
                    <motion.span
                      layoutId="discover-pill"
                      className="absolute inset-0 rounded-md bg-paper"
                      transition={{ type: 'spring', stiffness: 480, damping: 38 }}
                    />
                  ) : null}
                  <span className="relative">{t.label}</span>
                </button>
              )
            })}
          </div>
        </div>

        <ul
          id="discover-panel"
          role="tabpanel"
          aria-label={tab.label}
          className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 lg:gap-x-6"
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {tab.items.slice(0, 12).map((m, i) => (
              <motion.li
                key={m.id}
                layout
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96 }}
                transition={{
                  layout: { type: 'spring', stiffness: 260, damping: 32 },
                  opacity: { duration: 0.25, delay: Math.min(i, 8) * 0.04 },
                  y: { duration: 0.35, delay: Math.min(i, 8) * 0.04, ease: [0.22, 1, 0.36, 1] },
                }}
              >
                <PosterCard media={m} morph />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </LayoutGroup>
    </section>
  )
}
