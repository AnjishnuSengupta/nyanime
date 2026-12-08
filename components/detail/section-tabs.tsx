'use client'

import { useEffect, useState } from 'react'
import { motion } from 'motion/react'
import { scrollToId } from '@/components/shell/smooth-scroll'
import { cn } from '@/lib/utils'

export function SectionTabs({ sections }: { sections: { id: string; label: string }[] }) {
  const [active, setActive] = useState(sections[0]?.id)

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)
        if (visible[0]) setActive(visible[0].target.id)
      },
      { rootMargin: '-140px 0px -55% 0px' },
    )
    sections.forEach((s) => {
      const el = document.getElementById(s.id)
      if (el) observer.observe(el)
    })
    return () => observer.disconnect()
  }, [sections])

  return (
    <nav
      aria-label="Sections"
      className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-40 border-y border-rule bg-ink-0/95"
    >
      <ul className="rail mx-auto max-w-[1536px] gap-1 px-4 md:px-8">
        {sections.map((s) => (
          <li key={s.id} className="shrink-0">
            <a
              href={`#${s.id}`}
              onClick={(e) => {
                e.preventDefault()
                setActive(s.id)
                scrollToId(s.id)
              }}
              aria-current={active === s.id ? 'true' : undefined}
              className={cn(
                'relative flex h-12 items-center px-4 text-sm transition-colors',
                active === s.id ? 'text-paper' : 'text-graphite hover:text-paper',
              )}
            >
              {s.label}
              {active === s.id ? (
                <motion.span
                  layoutId="section-tab"
                  className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-blueline"
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                />
              ) : null}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}
