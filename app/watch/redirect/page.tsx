'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

export default function WatchRedirectPage() {
  const router = useRouter()

  useEffect(() => {
    const m = window.location.pathname.match(/^\/watch\/(\d+)/)
    if (m?.[1]) {
      router.replace(`/watch/${m[1]}/1`)
    } else {
      router.replace('/browse')
    }
  }, [router])

  return (
    <div className="mx-auto flex min-h-[60dvh] max-w-[1536px] items-center justify-center px-4 pt-24">
      <div className="skeleton h-12 w-48 rounded-md" />
    </div>
  )
}
