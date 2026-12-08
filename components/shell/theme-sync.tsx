'use client'

import { useEffect } from 'react'
import { useUserState, userActions } from '@/lib/user-store'

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferredPrompt: BeforeInstallPromptEvent | null = null
const installListeners = new Set<() => void>()

export function getInstallPrompt() {
  return deferredPrompt
}

export function subscribeInstallPrompt(cb: () => void) {
  installListeners.add(cb)
  return () => {
    installListeners.delete(cb)
  }
}

export async function triggerPwaInstall() {
  if (!deferredPrompt) return false
  await deferredPrompt.prompt()
  const res = await deferredPrompt.userChoice
  if (res.outcome === 'accepted') {
    deferredPrompt = null
    installListeners.forEach((l) => l())
    return true
  }
  return false
}

export function ThemeSync() {
  const { theme } = useUserState()

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme
    root.style.colorScheme = theme
    const color = theme === 'light' ? '#F1EFE9' : '#0D1014'
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]:not([media])')
    if (!meta) {
      meta = document.createElement('meta')
      meta.name = 'theme-color'
      document.head.appendChild(meta)
    }
    meta.content = color
  }, [theme])

  useEffect(() => {
    const key = 'nyanime.session.visited'
    if (!sessionStorage.getItem(key)) {
      sessionStorage.setItem(key, '1')
      userActions.bumpVisit()
    }
    const onInstall = (e: Event) => {
      e.preventDefault()
      deferredPrompt = e as BeforeInstallPromptEvent
      installListeners.forEach((l) => l())
    }
    window.addEventListener('beforeinstallprompt', onInstall)
    return () => window.removeEventListener('beforeinstallprompt', onInstall)
  }, [])

  return null
}
