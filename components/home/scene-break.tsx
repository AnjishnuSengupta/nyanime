'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useRef } from 'react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { useGSAP } from '@gsap/react'
import { ArrowRight } from 'lucide-react'
import type { Media } from '@/lib/types'
import { displayTitle } from '@/lib/format'

gsap.registerPlugin(ScrollTrigger, useGSAP)

export function SceneBreak({
  label,
  total,
  href,
  backdrop,
  posters,
}: {
  label: string
  total: number
  href: string
  backdrop: Media
  posters: Media[]
}) {
  const ref = useRef<HTMLElement>(null)

  useGSAP(
    () => {
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        const trigger = { trigger: ref.current, start: 'top bottom', end: 'bottom top', scrub: true }
        gsap.fromTo('[data-layer="bg"]', { yPercent: -12 }, { yPercent: 12, ease: 'none', scrollTrigger: trigger })
        gsap.fromTo('[data-layer="mid"]', { y: 70 }, { y: -70, ease: 'none', scrollTrigger: trigger })
        gsap.fromTo('[data-layer="fg"]', { y: 30 }, { y: -30, ease: 'none', scrollTrigger: trigger })
      })
      return () => mm.revert()
    },
    { scope: ref },
  )

  const bg = backdrop.bannerImage ?? backdrop.coverImage.extraLarge

  return (
    <section ref={ref} aria-label={label} className="cv-auto relative isolate overflow-hidden rounded-xl border border-rule">
      <div data-layer="bg" className="absolute inset-[-14%_0] -z-10">
        {bg ? (
          <Image src={bg} alt="" fill sizes="100vw" className="object-cover [filter:saturate(0.7)_brightness(0.45)]" />
        ) : null}
      </div>
      <div className="flex min-h-[420px] flex-col justify-between gap-10 p-6 md:min-h-[480px] md:flex-row md:items-center md:p-12">
        <div data-layer="fg" className="relative flex max-w-xl flex-col gap-4">
          <div
            aria-hidden
            className="absolute -inset-10 -z-10"
            style={{ background: 'radial-gradient(closest-side, color-mix(in oklab, var(--ink-0) 80%, transparent), transparent)' }}
          />
          <p className="font-condensed text-sm uppercase tracking-wide text-paper/80">Scene break</p>
          <h2 className="font-expanded text-4xl font-extrabold leading-none text-balance md:text-6xl">{label}</h2>
          <p className="text-base text-paper/85">
            {total > 0 && total < 1000 ? (
              <>
                <span className="font-display font-bold text-paper tabular">{total}</span>
                {' new shows on the table, led by '}
              </>
            ) : (
              'A fresh stack of shows on the table, led by '
            )}
            <span className="text-paper">{displayTitle(backdrop.title)}</span>.
          </p>
          <Link
            href={href}
            className="press mt-2 flex h-12 w-fit items-center gap-2 rounded-md bg-paper px-5 font-medium text-ink-0 hover:bg-paper/90"
          >
            Browse the season
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
        <div data-layer="mid" aria-hidden className="relative mx-auto h-64 w-72 shrink-0 md:mx-0 md:h-80 md:w-96">
          {posters.slice(0, 3).map((p, i) =>
            p.coverImage.large ? (
              <div
                key={p.id}
                className="absolute top-0 aspect-[2/3] w-[46%] overflow-hidden rounded-md shadow-[12px_20px_40px_-16px_rgb(0_0_0/0.9)]"
                style={{
                  left: `${i * 27}%`,
                  transform: `rotate(${(i - 1) * 7}deg) translateY(${i === 1 ? 0 : 24}px)`,
                  zIndex: i === 1 ? 2 : 1,
                }}
              >
                <Image src={p.coverImage.large} alt="" fill sizes="180px" className="object-cover" />
              </div>
            ) : null,
          )}
        </div>
      </div>
    </section>
  )
}
