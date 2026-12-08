'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { motion, useSpring, useTransform } from 'motion/react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { SectionHeading } from '@/components/cel/motifs'
import { useMediaQuery } from '@/hooks/use-client-env'

export type GenreTile = { name: string; posters: { src: string; color: string | null }[] }

function Collage({ tile }: { tile: GenreTile }) {
  return (
    <div className="relative h-40 w-full">
      {tile.posters.slice(0, 3).map((p, i) => (
        <div
          key={p.src}
          className="absolute top-2 aspect-[2/3] w-[38%] overflow-hidden rounded-md bg-ink-0 shadow-[8px_12px_24px_-12px_rgb(0_0_0/0.9)]"
          style={{
            left: `${8 + i * 24}%`,
            transform: `rotate(${(i - 1) * 6}deg) translateY(${i === 1 ? -6 : 4}px)`,
            zIndex: i === 1 ? 2 : 1,
            boxShadow: `inset 0 0 0 1px ${p.color ?? '#8a94a3'}55`,
          }}
        >
          <Image src={p.src} alt="" fill sizes="120px" className="object-cover" />
        </div>
      ))}
    </div>
  )
}

function TileFace({ tile }: { tile: GenreTile }) {
  return (
    <>
      <Collage tile={tile} />
      <span className="mt-4 font-condensed text-2xl font-bold uppercase tracking-wide text-paper">{tile.name}</span>
    </>
  )
}

export function GenreCylinder({ tiles }: { tiles: GenreTile[] }) {
  const desktop = useMediaQuery('(min-width: 1024px) and (prefers-reduced-motion: no-preference)')
  const [step, setStep] = useState(0)
  const n = tiles.length
  const angleStep = 360 / n
  const tileW = 240
  const radius = Math.round(tileW / 2 / Math.tan(Math.PI / n)) + 40
  const spring = useSpring(0, { stiffness: 70, damping: 18 })
  const rotate = useTransform(spring, (v) => `translateZ(${-radius}px) rotateY(${v}deg)`)
  const drag = useRef<{ x: number; start: number } | null>(null)

  useEffect(() => {
    spring.set(-step * angleStep)
  }, [step, angleStep, spring])

  const header = <SectionHeading eyebrow="Genres" title="Spin the cel cylinder" />

  if (!desktop) {
    return (
      <section aria-label="Genres" className="flex flex-col gap-6">
        {header}
        <div className="rail -mx-4 gap-3 px-4">
          {tiles.map((t) => (
            <Link
              key={t.name}
              href={`/browse?genre=${encodeURIComponent(t.name)}`}
              className="press flex w-56 shrink-0 flex-col rounded-lg border border-rule bg-ink-1 p-4"
            >
              <TileFace tile={t} />
            </Link>
          ))}
        </div>
      </section>
    )
  }

  return (
    <section aria-label="Genres" className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-4">
        {header}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setStep((s) => s - 1)}
            aria-label="Previous genre"
            className="press flex size-11 items-center justify-center rounded-md border border-rule text-paper hover:border-paper/50"
          >
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <button
            type="button"
            onClick={() => setStep((s) => s + 1)}
            aria-label="Next genre"
            className="press flex size-11 items-center justify-center rounded-md border border-rule text-paper hover:border-paper/50"
          >
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>
      </div>
      <div
        className="relative h-[340px] cursor-grab select-none touch-pan-y [perspective:1600px] active:cursor-grabbing"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') setStep((s) => s + 1)
          if (e.key === 'ArrowLeft') setStep((s) => s - 1)
        }}
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('a')) e.preventDefault()
          drag.current = { x: e.clientX, start: spring.get() }
          ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (!drag.current) return
          spring.jump(drag.current.start + (e.clientX - drag.current.x) * 0.25)
        }}
        onPointerUp={(e) => {
          if (!drag.current) return
          const moved = Math.abs(e.clientX - drag.current.x)
          drag.current = null
          if (moved < 6) {
            const link = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('a')
            link?.click()
            return
          }
          setStep(Math.round(-spring.get() / angleStep))
          spring.set(-Math.round(-spring.get() / angleStep) * angleStep)
        }}
      >
        <motion.div
          className="absolute left-1/2 top-4 h-[300px] [transform-style:preserve-3d]"
          style={{ width: tileW, marginLeft: -tileW / 2, transform: rotate }}
        >
          {tiles.map((t, i) => (
            <Link
              key={t.name}
              href={`/browse?genre=${encodeURIComponent(t.name)}`}
              draggable={false}
              onFocus={() => setStep(i + Math.round(step / n) * n)}
              className="absolute inset-0 flex flex-col rounded-lg border border-rule bg-ink-1 p-4 [backface-visibility:hidden]"
              style={{ transform: `rotateY(${i * angleStep}deg) translateZ(${radius}px)` }}
            >
              <TileFace tile={t} />
            </Link>
          ))}
        </motion.div>
      </div>
    </section>
  )
}
