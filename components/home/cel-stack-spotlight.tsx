'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion, type Variants } from 'motion/react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { useGSAP } from '@gsap/react'
import { ChevronLeft, ChevronRight, Info, Pause, Play, Star } from 'lucide-react'
import type { Media } from '@/lib/types'
import { displayTitle, formatLabel, scoreLabel, shortDescription } from '@/lib/format'
import { Crosshairs, PegHoles } from '@/components/cel/motifs'
import { ScrollPalmCue } from '@/components/home/scroll-palm-cue'
import { lenisRef } from '@/components/shell/smooth-scroll'
import { isLowEndDevice, useMediaQuery } from '@/hooks/use-client-env'
import { useUserState } from '@/lib/user-store'
import { cn } from '@/lib/utils'

gsap.registerPlugin(ScrollTrigger, useGSAP)

const AUTO_ADVANCE_S = 9
const clamp = (v: number, min = -1, max = 1) => Math.min(max, Math.max(min, v))

const slide: Variants = {
  enter: {},
  center: { transition: { staggerChildren: 0.06 } },
  exit: { transition: { staggerChildren: 0.05, staggerDirection: -1 } },
}

// Peel from the bottom-right corner like flipping animation paper; the top-left stays on the pegs.
const plane: Variants = {
  enter: { opacity: 0, scale: 0.96, z: -20 },
  center: { opacity: 1, scale: 1, z: 0, rotateX: 0, rotateY: 0, rotateZ: 0, x: 0, y: 0, transition: { duration: 0.6, ease: [0.22, 1, 0.36, 1] } },
  exit: {
    opacity: 0,
    z: 40,
    rotateX: 22,
    rotateY: -28,
    rotateZ: -5,
    x: '-6%',
    y: '-10%',
    transition: { duration: 0.5, ease: [0.65, 0, 0.35, 1] },
  },
}
const fade: Variants = {
  enter: { opacity: 0 },
  center: { opacity: 1, transition: { duration: 0.15 } },
  exit: { opacity: 0, transition: { duration: 0.15 } },
}

export function CelStackSpotlight({ items }: { items: Media[] }) {
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [interacting, setInteracting] = useState(false)
  const [tabHidden, setTabHidden] = useState(false)
  const [showScrollCue, setShowScrollCue] = useState(false)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const scrollHandledRef = useRef(false)

  const wrapRef = useRef<HTMLDivElement>(null)
  const pinRef = useRef<HTMLElement>(null)
  const sceneRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const tilt = useRef({ tx: 0, ty: 0, x: 0, y: 0, raf: 0, enabled: false })
  const drag = useRef<{ x: number; y: number; id: number } | null>(null)

  const item = items[index]
  const count = items.length
  const go = useCallback((delta: number) => setIndex((i) => (i + delta + count) % count), [count])

  useEffect(() => {
    const onVis = () => setTabHidden(document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  const scrollToScheduleHalf = useCallback(() => {
    scrollHandledRef.current = true
    setShowScrollCue(false)
    const scheduleHeading = document.getElementById('airing-title')
    const scheduleSection = scheduleHeading?.closest('section') ?? scheduleHeading
    let targetY = Math.round(window.innerHeight * 1.15)
    if (scheduleSection) {
      const rect = scheduleSection.getBoundingClientRect()
      const sectionTop = rect.top + window.scrollY
      const halfReveal = Math.min(rect.height * 0.52, window.innerHeight * 0.48)
      targetY = Math.max(Math.round(window.innerHeight * 0.85), Math.round(sectionTop + halfReveal - window.innerHeight))
    }
    if (lenisRef.current) {
      lenisRef.current.scrollTo(targetY, { duration: 1.35 })
    } else {
      window.scrollTo({ top: targetY, behavior: reduced ? 'auto' : 'smooth' })
    }
  }, [reduced])

  // Show closed-palm twitching finger cue after 15s at top spotlight; auto-scroll half into schedule after 30s.
  useEffect(() => {
    if (typeof window === 'undefined' || scrollHandledRef.current || window.scrollY > 40) return

    let cueTimer: ReturnType<typeof setTimeout> | undefined
    let autoScrollTimer: ReturnType<typeof setTimeout> | undefined

    const cancelTimers = () => {
      scrollHandledRef.current = true
      clearTimeout(cueTimer)
      clearTimeout(autoScrollTimer)
      setShowScrollCue(false)
    }

    const onScroll = () => {
      if (window.scrollY > 40) cancelTimers()
    }
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > 6) cancelTimers()
    }
    const onTouchMove = () => {
      if (window.scrollY > 12) cancelTimers()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowDown', 'PageDown', 'Space', ' ', 'End'].includes(e.key)) cancelTimers()
    }

    cueTimer = setTimeout(() => {
      if (!scrollHandledRef.current && window.scrollY <= 40 && !document.hidden) {
        setShowScrollCue(true)
      }
    }, 15_000)

    autoScrollTimer = setTimeout(() => {
      if (!scrollHandledRef.current && window.scrollY <= 40 && !document.hidden) {
        scrollToScheduleHalf()
      }
    }, 30_000)

    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('wheel', onWheel, { passive: true })
    window.addEventListener('touchmove', onTouchMove, { passive: true })
    window.addEventListener('keydown', onKeyDown)

    return () => {
      clearTimeout(cueTimer)
      clearTimeout(autoScrollTimer)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('wheel', onWheel)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [scrollToScheduleHalf])

  // Pointer, gyroscope and drag tilt. A lerped rAF loop writes --px/--py and stops once settled.
  useEffect(() => {
    const stage = stageRef.current
    const scene = sceneRef.current
    if (!stage || !scene || reduced || isLowEndDevice()) return
    const t = tilt.current
    t.enabled = true

    const loop = () => {
      t.x += (t.tx - t.x) * 0.14
      t.y += (t.ty - t.y) * 0.14
      stage.style.setProperty('--px', t.x.toFixed(4))
      stage.style.setProperty('--py', t.y.toFixed(4))
      if (Math.abs(t.tx - t.x) > 0.001 || Math.abs(t.ty - t.y) > 0.001) t.raf = requestAnimationFrame(loop)
      else t.raf = 0
    }
    const kick = () => {
      if (!t.raf) t.raf = requestAnimationFrame(loop)
    }

    const fine = window.matchMedia('(hover: hover) and (pointer: fine)').matches
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const r = scene.getBoundingClientRect()
      t.tx = clamp(((e.clientX - r.left) / r.width) * 2 - 1)
      t.ty = clamp(((e.clientY - r.top) / r.height) * 2 - 1)
      kick()
    }
    const onLeave = () => {
      t.tx = 0
      t.ty = 0
      kick()
    }
    const onOrient = (e: DeviceOrientationEvent) => {
      if (drag.current || e.gamma === null || e.beta === null) return
      t.tx = clamp(e.gamma / 25)
      t.ty = clamp((e.beta - 45) / 25)
      kick()
    }

    if (fine) {
      scene.addEventListener('pointermove', onMove)
      scene.addEventListener('pointerleave', onLeave)
    } else if ('DeviceOrientationEvent' in window) {
      window.addEventListener('deviceorientation', onOrient)
    }
    ;(t as typeof t & { kick?: () => void }).kick = kick

    return () => {
      t.enabled = false
      cancelAnimationFrame(t.raf)
      t.raf = 0
      scene.removeEventListener('pointermove', onMove)
      scene.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('deviceorientation', onOrient)
    }
  }, [reduced])

  const kickTilt = () => (tilt.current as typeof tilt.current & { kick?: () => void }).kick?.()

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' || (e.target as HTMLElement).closest('a,button')) return
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
    setInteracting(true)
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId || !tilt.current.enabled) return
    tilt.current.tx = clamp((e.clientX - d.x) / 140)
    tilt.current.ty = clamp((e.clientY - d.y) / 140)
    kickTilt()
  }
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const dx = e.clientX - d.x
    const dy = e.clientY - d.y
    drag.current = null
    tilt.current.tx = 0
    tilt.current.ty = 0
    kickTilt()
    if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4) go(dx < 0 ? 1 : -1)
    setTimeout(() => setInteracting(false), 1200)
  }

  // Scroll: desktop pins and explodes the stack apart in Z, then drops it into the rails. Mobile gets a short parallax exit.
  useGSAP(
    () => {
      const stage = stageRef.current
      const pin = pinRef.current
      if (!stage || !pin) return
      const mm = gsap.matchMedia()
      mm.add(
        {
          desktop: '(min-width: 1024px) and (pointer: fine) and (prefers-reduced-motion: no-preference)',
          mobile: '((max-width: 1023px), (pointer: coarse)) and (prefers-reduced-motion: no-preference)',
        },
        (ctx) => {
          const state = { explode: 0, drop: 0, exit: 0 }
          const apply = () => {
            stage.style.setProperty('--explode', state.explode.toFixed(4))
            stage.style.setProperty('--drop', state.drop.toFixed(4))
            stage.style.setProperty('--exit', state.exit.toFixed(4))
          }
          if (ctx.conditions?.desktop) {
            gsap
              .timeline({
                onUpdate: apply,
                scrollTrigger: { trigger: pin, start: 'top top', end: '+=120%', pin: true, scrub: 0.6, anticipatePin: 1 },
              })
              .to(state, { explode: 1, duration: 0.6, ease: 'none' })
              .to(state, { drop: 1, duration: 0.4, ease: 'power1.in' })
          } else {
            gsap.to(state, {
              exit: 1,
              ease: 'none',
              onUpdate: apply,
              scrollTrigger: { trigger: pin, start: 'top top', end: 'bottom top', scrub: true },
            })
          }
          return () => {
            state.explode = state.drop = state.exit = 0
            apply()
          }
        },
      )
      return () => mm.revert()
    },
    { scope: wrapRef },
  )

  const autoplay = !paused && !interacting && !tabHidden
  const userState = useUserState()
  const tint = item.coverImage.color ?? '#5b8cff'
  const title = displayTitle(item.title)
  const score = scoreLabel(item.averageScore)
  const savedProgress = userState.progress[item.id]
  const watchEp = savedProgress?.episode ?? 1
  const watchLabel = savedProgress ? `Continue EP ${watchEp}` : 'Watch EP 1'
  const titleSize =
    title.length > 48
      ? 'text-[clamp(1.6rem,6.4vw,2.2rem)] lg:text-[clamp(2rem,3.2vw,3.25rem)]'
      : title.length > 26
        ? 'text-[clamp(1.85rem,7.4vw,2.6rem)] lg:text-[clamp(2.4rem,4vw,4rem)]'
        : 'text-[clamp(2.1rem,9vw,3rem)] lg:text-[clamp(2.8rem,5vw,5rem)]'
  const v = reduced ? fade : plane

  return (
    <div ref={wrapRef}>
      <section
        ref={pinRef}
        aria-roledescription="carousel"
        aria-label="Spotlight"
        className="relative h-[100svh] min-h-[600px] overflow-hidden"
        onPointerEnter={(e) => e.pointerType === 'mouse' && setInteracting(true)}
        onPointerLeave={(e) => e.pointerType === 'mouse' && setInteracting(false)}
        onFocus={() => setInteracting(true)}
        onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setInteracting(false)}
      >
        <div
          ref={sceneRef}
          tabIndex={0}
          aria-label={`Spotlight: ${title}. Use left and right arrow keys to change title.`}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') go(1)
            if (e.key === 'ArrowLeft') go(-1)
          }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="absolute inset-0 touch-pan-y outline-none [perspective:1400px]"
        >
          <div
            ref={stageRef}
            className="absolute inset-0"
            style={{ '--tint': tint } as React.CSSProperties}
          >
            {/* Plane A: background painting, kept in a flat z-0 layer so 3D cels can never rotate behind it */}
            <div
              className="grain absolute inset-[-6%] z-0"
              style={{
                transform:
                  'translate3d(calc(var(--px,0) * -28px), calc(var(--py,0) * -18px + var(--exit,0) * 90px), 0) scale(calc(1.12 + var(--explode,0) * 0.06))',
              }}
            >
              <AnimatePresence initial={false}>
                <motion.div
                  key={item.id}
                  className="absolute inset-0"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: { duration: 0.7 } }}
                  exit={{ opacity: 0, transition: { duration: 0.7, delay: 0.15 } }}
                >
                  {item.bannerImage || item.coverImage.extraLarge ? (
                    <Image
                      src={item.bannerImage ?? item.coverImage.extraLarge!}
                      alt=""
                      fill
                      priority={index === 0}
                      sizes="100vw"
                      className="object-cover [filter:saturate(0.8)_brightness(0.62)]"
                    />
                  ) : null}
                </motion.div>
              </AnimatePresence>
              <div
                className="absolute inset-0 hidden lg:block"
                style={{
                  background:
                    'linear-gradient(to right, rgb(13 16 20 / 0.88) 0%, rgb(13 16 20 / 0.62) 48%, transparent 80%)',
                }}
              />
              <div
                className="absolute inset-x-0 bottom-0 h-2/3"
                style={{ background: 'linear-gradient(to top, #0D1014 8%, transparent)' }}
              />
            </div>

            {/* The rotating 3D cel stack: planes B, C, and D move together cleanly in bold 3D above Plane A */}
            <div className="absolute inset-0 z-10 [perspective:1100px]">
              <div
                className="absolute inset-0 [transform-style:preserve-3d]"
                style={{
                  transform:
                    'rotateX(calc(var(--py,0) * -10deg)) rotateY(calc(var(--px,0) * 16deg - var(--explode,0) * 22deg)) translate3d(0, calc(var(--drop,0) * 24% + var(--exit,0) * 8%), 0) scale(calc(1 - var(--drop,0) * 0.28))',
                }}
              >
                <AnimatePresence initial={false}>
                  <motion.div
                    key={item.id}
                    variants={slide}
                    initial="enter"
                    animate="center"
                    exit="exit"
                    className="pointer-events-none absolute inset-0 [transform-style:preserve-3d]"
                  >
                    {/* Plane C: effects cel */}
                    <div
                      className="absolute inset-y-0 right-0 w-full lg:w-[62%] [transform-style:preserve-3d]"
                      style={{
                        transform:
                          'translate3d(calc(var(--px,0) * 44px), calc(var(--py,0) * 28px), 0) translateZ(calc(24px + var(--explode,0) * 150px))',
                      }}
                    >
                      <motion.div variants={v} className="absolute inset-0 overflow-hidden" style={{ transformOrigin: '0% 0%' }}>
                        <div className="speedlines" />
                        <div className="dust" />
                      </motion.div>
                    </div>

                    {/* Plane B: character cel (small 3D poster on the right) */}
                    <div className="absolute inset-x-0 top-[calc(4.5rem+env(safe-area-inset-top))] flex justify-center [transform-style:preserve-3d] lg:inset-y-0 lg:left-auto lg:right-[8%] lg:top-0 lg:items-center">
                      <div
                        className="[transform-style:preserve-3d]"
                        style={{
                          transform:
                            'translate3d(calc(var(--px,0) * 32px), calc(var(--py,0) * 22px), 0) translateZ(calc(40px + var(--explode,0) * 60px)) rotateX(calc(var(--py,0) * -5deg)) rotateY(calc(var(--px,0) * 7deg))',
                          backfaceVisibility: 'hidden',
                        }}
                      >
                        <motion.div
                          variants={v}
                          style={{ transformOrigin: '0% 0%' }}
                          className="relative aspect-[2/3] w-[min(58vw,29svh)] overflow-hidden rounded-lg bg-[#161B22] shadow-[18px_28px_50px_-20px_rgb(0_0_0/0.85)] lg:w-[clamp(220px,21vw,340px)]"
                        >
                          {item.coverImage.extraLarge ? (
                            <Image
                              src={item.coverImage.extraLarge}
                              alt={`${title} poster`}
                              fill
                              priority={index === 0}
                              sizes="(min-width: 1024px) 22vw, 60vw"
                              className="object-cover"
                            />
                          ) : null}
                          <div
                            aria-hidden
                            className="absolute inset-0 mix-blend-screen"
                            style={{
                              background:
                                'radial-gradient(circle at calc(50% + var(--px,0) * 45%) calc(28% + var(--py,0) * 30%), rgb(255 255 255 / 0.22), transparent 46%)',
                            }}
                          />
                          <div
                            aria-hidden
                            className="absolute inset-0 rounded-lg"
                            style={{ boxShadow: `inset 0 1px 0 rgb(236 232 223 / 0.35), inset 0 0 0 1px ${tint}44` }}
                          />
                        </motion.div>
                      </div>
                    </div>

                    {/* Plane D: laid-back 3D title & description cel, tilted together with the poster without aggressive Z blur */}
                    <div className="absolute inset-x-0 bottom-[calc(11.5rem+env(safe-area-inset-bottom))] px-4 [transform-style:preserve-3d] lg:top-16 lg:bottom-24 lg:left-[6vw] lg:right-auto lg:flex lg:w-[min(560px,42vw)] lg:items-center lg:px-0">
                      <div
                        style={{
                          transform:
                            'translate3d(calc(var(--px,0) * 40px - var(--explode,0) * 12vw), calc(var(--py,0) * 24px + var(--exit,0) * 44px), 0) translateZ(calc(56px + var(--explode,0) * 150px))',
                          opacity: 'calc(1 - max(0, (var(--explode,0) - 0.15) * 1.15) - var(--exit,0))',
                          backfaceVisibility: 'hidden',
                        }}
                      >
                        <motion.div variants={v} className="pointer-events-auto relative flex flex-col gap-3 text-[#ECE8DF] antialiased lg:gap-4">
                          <div
                            aria-hidden
                            className="absolute -inset-x-10 -inset-y-12 -z-10"
                            style={{
                              background: 'radial-gradient(closest-side, rgb(13 16 20 / 0.84), transparent)',
                            }}
                          />
                          {item.title.native ? (
                            <p lang="ja" className="truncate text-sm text-[#ECE8DF]/80">
                              {item.title.native}
                            </p>
                          ) : null}
                          <h2
                            className={cn(
                              'line-clamp-3 font-display font-extrabold tracking-tight text-[#ECE8DF] text-balance [font-stretch:100%] lg:[font-stretch:125%]',
                              titleSize,
                              'leading-[1.02]',
                            )}
                          >
                            {title}
                          </h2>
                          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[#ECE8DF]/85 tabular">
                            {score ? (
                              <span className="flex items-center gap-1 text-[#ECE8DF]">
                                <Star className="size-3.5 fill-current" aria-hidden />
                                <span className="sr-only">Score</span>
                                {score}
                              </span>
                            ) : null}
                            {item.genres.slice(0, 2).map((g) => (
                              <span key={g}>{g}</span>
                            ))}
                            {item.seasonYear ? <span>{item.seasonYear}</span> : null}
                            {item.episodes ? <span>{item.episodes} eps</span> : null}
                            {formatLabel(item.format) ? (
                              <span className="rounded-sm border border-[#ECE8DF]/25 px-1.5">{formatLabel(item.format)}</span>
                            ) : null}
                          </p>
                          <p className="line-clamp-2 max-w-prose text-sm leading-relaxed text-[#ECE8DF]/85 md:text-base">
                            {shortDescription(item.description)}
                          </p>
                          <div className="mt-1 flex gap-3">
                            <Link
                              href={`/watch/${item.id}/${watchEp}`}
                              prefetch={false}
                              className="press flex h-12 flex-1 items-center justify-center gap-2 rounded-md bg-blueline px-6 font-medium text-[var(--on-blueline)] transition-colors hover:bg-blueline/90 lg:flex-none"
                            >
                              <Play className="size-4 fill-current" aria-hidden />
                              {watchLabel}
                            </Link>
                            <Link
                              href={`/anime/${item.id}`}
                              prefetch={false}
                              className="press flex h-12 flex-1 items-center justify-center gap-2 rounded-md border border-[#ECE8DF]/35 bg-[#0D1014]/55 px-6 font-medium text-[#ECE8DF] transition-colors hover:border-[#ECE8DF]/70 lg:flex-none"
                            >
                              <Info className="size-4" aria-hidden />
                              Details
                            </Link>
                          </div>
                        </motion.div>
                      </div>
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </div>
        </div>

        <PegHoles className="pointer-events-none absolute left-1/2 top-[calc(4.75rem+env(safe-area-inset-top))] z-30 hidden -translate-x-1/2 lg:flex" />
        <Crosshairs className="bottom-8 left-8 right-8 top-24 z-30 hidden lg:block" />

        {/* Peg-hole progress + controls */}
        <div className="absolute inset-x-0 bottom-[calc(7.6rem+env(safe-area-inset-bottom))] z-30 flex items-center justify-between gap-3 px-4 lg:bottom-12 lg:left-12 lg:right-12 lg:px-0">
          <div className="flex items-center" role="group" aria-label="Choose spotlight title">
            {items.map((m, i) => {
              const active = i === index
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setIndex(i)}
                  aria-label={`Show ${displayTitle(m.title)}`}
                  aria-current={active ? 'true' : undefined}
                  className="flex h-11 items-center justify-center px-1.5"
                >
                  <span
                    className={cn(
                      'relative block h-2.5 overflow-hidden rounded-full bg-ink-0/80 shadow-[inset_0_1px_2px_rgb(0_0_0/0.8),0_0_0_1px_var(--rule)] transition-[width] duration-300 ease-[var(--ease-out)]',
                      active ? 'w-10' : 'w-2.5',
                    )}
                  >
                    {active ? (
                      <span
                        key={`${index}-${m.id}`}
                        className="absolute inset-0 origin-left rounded-full bg-blueline"
                        style={{
                          animation: `peg-fill ${AUTO_ADVANCE_S}s linear both`,
                          animationPlayState: autoplay ? 'running' : 'paused',
                        }}
                        onAnimationEnd={() => go(1)}
                      />
                    ) : null}
                  </span>
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => setPaused((p) => !p)}
              className="press ml-1 flex size-11 items-center justify-center rounded-md text-paper/80 hover:text-paper"
              aria-label={paused ? 'Resume auto-advance' : 'Pause auto-advance'}
            >
              {paused ? <Play className="size-4" aria-hidden /> : <Pause className="size-4" aria-hidden />}
            </button>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => go(-1)}
              aria-label="Previous title"
              className="press flex size-11 items-center justify-center rounded-md border border-rule bg-ink-0/50 text-paper hover:border-paper/50"
            >
              <ChevronLeft className="size-5" aria-hidden />
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              aria-label="Next title"
              className="press flex size-11 items-center justify-center rounded-md border border-rule bg-ink-0/50 text-paper hover:border-paper/50"
            >
              <ChevronRight className="size-5" aria-hidden />
            </button>
          </div>
        </div>

        <ScrollPalmCue
          visible={showScrollCue}
          reduced={reduced}
          onScrollNow={scrollToScheduleHalf}
          className="absolute bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 lg:bottom-8"
        />

        <p className="sr-only" aria-live="polite">
          {`Title ${index + 1} of ${count}: ${title}`}
        </p>
      </section>
    </div>
  )
}
