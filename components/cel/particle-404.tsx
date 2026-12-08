'use client'

import { useEffect, useRef } from 'react'
import { isLowEndDevice, useMediaQuery } from '@/hooks/use-client-env'

type Particle = {
  ox: number
  oy: number
  x: number
  y: number
  vx: number
  vy: number
  size: number
  accent: boolean
}

export function Particle404() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || reduced || isLowEndDevice()) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    let raf = 0
    const pointer = { x: -9999, y: -9999, active: false }
    let particles: Particle[] = []

    const build = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = canvas.clientWidth || 320
      const h = canvas.clientHeight || 200
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      ctx.clearRect(0, 0, w, h)
      ctx.fillStyle = '#ECE8DF'
      ctx.font = `800 ${Math.round(h * 0.62)}px system-ui, sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText('404', w / 2, h / 2 + 4)

      const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data
      particles = []
      const step = Math.max(4, Math.round(4 * dpr))
      for (let py = 0; py < canvas.height; py += step) {
        for (let px = 0; px < canvas.width; px += step) {
          const alpha = img[(py * canvas.width + px) * 4 + 3]
          if (alpha > 120) {
            const x = px / dpr
            const y = py / dpr
            particles.push({
              ox: x,
              oy: y,
              x,
              y,
              vx: 0,
              vy: 0,
              size: 1.9,
              accent: Math.random() < 0.14,
            })
          }
        }
      }
      ctx.clearRect(0, 0, w, h)
    }

    build()

    const render = () => {
      const w = canvas.clientWidth || 320
      const h = canvas.clientHeight || 200
      const styles = getComputedStyle(document.documentElement)
      const paper = styles.getPropertyValue('--paper').trim() || '#ECE8DF'
      const blueline = styles.getPropertyValue('--blueline').trim() || '#5B8CFF'

      ctx.clearRect(0, 0, w, h)
      const radius = 72
      for (const p of particles) {
        if (pointer.active) {
          const dx = p.x - pointer.x
          const dy = p.y - pointer.y
          const dist = Math.hypot(dx, dy)
          if (dist < radius && dist > 0.1) {
            const force = (1 - dist / radius) * 5.5
            p.vx += (dx / dist) * force
            p.vy += (dy / dist) * force
          }
        }
        p.vx += (p.ox - p.x) * 0.08
        p.vy += (p.oy - p.y) * 0.08
        p.vx *= 0.82
        p.vy *= 0.82
        p.x += p.vx
        p.y += p.vy

        ctx.fillStyle = p.accent ? blueline : paper
        ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size)
      }
      raf = requestAnimationFrame(render)
    }

    raf = requestAnimationFrame(render)

    const updatePoint = (clientX: number, clientY: number) => {
      const r = canvas.getBoundingClientRect()
      pointer.x = clientX - r.left
      pointer.y = clientY - r.top
      pointer.active = true
    }

    const onPointerMove = (e: PointerEvent) => updatePoint(e.clientX, e.clientY)
    const onPointerLeave = () => {
      pointer.active = false
    }
    const onResize = () => build()

    canvas.addEventListener('pointermove', onPointerMove)
    canvas.addEventListener('pointerdown', onPointerMove)
    canvas.addEventListener('pointerleave', onPointerLeave)
    canvas.addEventListener('pointerup', onPointerLeave)
    window.addEventListener('resize', onResize)

    return () => {
      cancelAnimationFrame(raf)
      canvas.removeEventListener('pointermove', onPointerMove)
      canvas.removeEventListener('pointerdown', onPointerMove)
      canvas.removeEventListener('pointerleave', onPointerLeave)
      canvas.removeEventListener('pointerup', onPointerLeave)
      window.removeEventListener('resize', onResize)
    }
  }, [reduced])

  if (reduced || isLowEndDevice()) {
    return <span className="font-expanded text-8xl font-extrabold text-paper/90 tabular">404</span>
  }

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="404"
      className="h-44 w-full touch-none"
    />
  )
}
