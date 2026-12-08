'use client'

import { PegHoles } from '@/components/cel/motifs'

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto flex min-h-[70svh] max-w-xl flex-col items-center justify-center gap-5 px-4 pt-24 text-center">
      <PegHoles />
      <h1 className="font-display text-2xl font-bold text-balance">The light table flickered.</h1>
      <p className="text-graphite">AniList did not answer in time. Give it another try.</p>
      <button type="button" onClick={reset} className="press flex h-12 items-center rounded-md bg-blueline px-6 font-medium text-ink-0">
        Try again
      </button>
    </div>
  )
}
