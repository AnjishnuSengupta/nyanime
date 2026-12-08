import Link from 'next/link'
import { Crosshairs, PegHoles } from '@/components/cel/motifs'
import { Particle404 } from '@/components/cel/particle-404'

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[80svh] max-w-xl flex-col items-center justify-center gap-6 px-4 pt-24 text-center">
      <div className="relative flex aspect-[4/3] w-full max-w-sm items-center justify-center rounded-lg border border-rule bg-ink-1 p-6">
        <PegHoles className="absolute left-1/2 top-4 -translate-x-1/2" />
        <Crosshairs inset={-12} />
        <Particle404 />
      </div>
      <h1 className="font-display text-2xl font-bold text-balance">This frame got lost in the edit.</h1>
      <Link href="/" className="press flex h-12 items-center rounded-md bg-blueline px-6 font-medium text-[var(--on-blueline)]">
        Back to Home
      </Link>
    </div>
  )
}
