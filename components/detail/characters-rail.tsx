'use client'

import Image from 'next/image'
import { useRef } from 'react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { useGSAP } from '@gsap/react'
import type { Character } from '@/lib/types'
import { SectionHeading } from '@/components/cel/motifs'

gsap.registerPlugin(ScrollTrigger, useGSAP)

function CharacterCard({ c }: { c: Character }) {
  const va = c.voiceActors[0]
  return (
    <li
      tabIndex={0}
      className="group w-44 shrink-0 rounded-lg outline-none [perspective:900px] md:w-52"
      aria-label={`${c.node.name.full}, ${c.role.toLowerCase()} character${va ? `, voiced by ${va.name.full}` : ''}`}
    >
      <div className="relative aspect-[3/4] transition-transform duration-500 ease-[var(--ease-out)] [transform-style:preserve-3d] [@media(hover:hover)]:group-hover:[transform:rotateY(180deg)] group-focus-visible:[transform:rotateY(180deg)]">
        <div className="absolute inset-0 overflow-hidden rounded-lg border border-rule bg-ink-1 [backface-visibility:hidden]">
          {c.node.image.large ? (
            <Image src={c.node.image.large} alt="" fill sizes="208px" className="object-cover" />
          ) : null}
          <div
            className="absolute inset-x-0 bottom-0 flex flex-col p-3"
            style={{ background: 'linear-gradient(to top, color-mix(in oklab, var(--ink-0) 92%, transparent), transparent)' }}
          >
            <span className="text-sm font-medium text-paper">{c.node.name.full}</span>
            {c.node.name.native ? (
              <span lang="ja" className="text-sm text-paper/70">
                {c.node.name.native}
              </span>
            ) : null}
          </div>
        </div>
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-lg border border-rule bg-ink-1 p-4 text-center [backface-visibility:hidden] [transform:rotateY(180deg)]">
          {va?.image.medium ? (
            <span className="relative size-20 overflow-hidden rounded-full ring-1 ring-blueline/60">
              <Image src={va.image.medium} alt="" fill sizes="80px" className="object-cover" />
            </span>
          ) : null}
          <span className="font-condensed text-sm uppercase tracking-wide text-graphite">Voice</span>
          <span className="text-sm font-medium text-paper">{va?.name.full ?? 'Unknown'}</span>
          {va?.name.native ? (
            <span lang="ja" className="text-sm text-paper/70">
              {va.name.native}
            </span>
          ) : null}
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-sm">
        <span className="text-graphite">{c.role === 'MAIN' ? 'Main' : c.role === 'SUPPORTING' ? 'Supporting' : 'Background'}</span>
        {va ? <span className="truncate text-graphite md:hidden">{va.name.full}</span> : null}
      </div>
    </li>
  )
}

/** Desktop: vertical scroll moves the cards sideways (pinned). Mobile: native snap rail. */
export function CharactersRail({ characters }: { characters: Character[] }) {
  const wrap = useRef<HTMLDivElement>(null)
  const pin = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLUListElement>(null)

  useGSAP(
    () => {
      const mm = gsap.matchMedia()
      mm.add('(min-width: 1024px) and (pointer: fine) and (prefers-reduced-motion: no-preference)', () => {
        const el = track.current
        if (!el) return
        const distance = () => Math.max(0, el.scrollWidth - el.clientWidth)
        if (distance() < 40) return
        gsap.to(el, {
          x: () => -distance(),
          ease: 'none',
          scrollTrigger: {
            trigger: pin.current,
            start: 'top top+=140',
            end: () => `+=${distance()}`,
            pin: true,
            scrub: 0.5,
            invalidateOnRefresh: true,
          },
        })
      })
      return () => mm.revert()
    },
    { scope: wrap },
  )

  return (
    <div ref={wrap}>
      <div ref={pin} className="flex flex-col gap-6 py-2">
        <SectionHeading eyebrow="Cast" title="Characters" />
        <ul ref={track} className="rail -mx-4 gap-4 px-4 lg:mx-0 lg:overflow-visible lg:px-0">
          {characters.map((c) => (
            <CharacterCard key={c.node.id} c={c} />
          ))}
        </ul>
      </div>
    </div>
  )
}
