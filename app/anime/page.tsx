'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

export default function AnimeIndexPage() {
  const router = useRouter()
  useEffect(() => {
    router.replace('/browse')
  }, [router])
  return null
}
