'use client'

import Link from 'next/link'
import { useState } from 'react'
import { CheckCircle2, Info, Terminal, XCircle } from 'lucide-react'
import { PegHoles } from '@/components/cel/motifs'
import { PageTransition } from '@/components/shell/page-transition'
import { getFirebaseClient } from '@/lib/firebase'
import { useUserState } from '@/lib/user-store'

async function postWithTimeout(url: string, body: string, timeoutMs = 2500): Promise<boolean> {
  const controller = new AbortController()
  const timer = window.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: controller.signal,
    })
    return res.ok
  } catch {
    return false
  } finally {
    window.clearTimeout(timer)
  }
}

export default function CliLoginPage() {
  const state = useUserState()
  const [status, setStatus] = useState<'idle' | 'authorizing' | 'success' | 'error'>('idle')
  const [errorMsg, setErrorMsg] = useState('')

  const handleAuthorize = async () => {
    setStatus('authorizing')
    setErrorMsg('')
    try {
      const sp = new URLSearchParams(window.location.search)
      const requestedPort = sp.get('port')
      const oauthState = sp.get('state')
      const parsedPort = requestedPort ? parseInt(requestedPort, 10) : 0
      const candidatePorts =
        Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535
          ? [String(parsedPort)]
          : ['8080', '4000']
      const candidateHosts = ['localhost', '127.0.0.1']

      const fbClient = await getFirebaseClient()
      const currentUser = fbClient?.auth.currentUser
      const idToken = await currentUser?.getIdToken().catch(() => undefined)
      const refreshToken = currentUser?.refreshToken || undefined
      const payload = JSON.stringify({
        token: state.user.uid || state.user.email || 'local-session',
        ...(idToken ? { idToken } : {}),
        ...(refreshToken ? { refreshToken } : {}),
        ...(oauthState ? { state: oauthState } : {}),
        username: state.user.name,
      })

      let delivered = false
      for (const port of candidatePorts) {
        for (const host of candidateHosts) {
          const ok = await postWithTimeout(`http://${host}:${port}/callback`, payload)
          if (ok) {
            delivered = true
            break
          }
        }
        if (delivered) break
      }

      if (!delivered) {
        throw new Error(
          'No active Ny-CLI login listener was found on localhost:8080 or 4000. Ny-CLI only opens this listener during its login prompt and closes it as soon as you sign in.',
        )
      }

      setStatus('success')
    } catch (err) {
      setStatus('error')
      setErrorMsg(err instanceof Error ? err.message : 'Authorization failed.')
    }
  }

  return (
    <PageTransition>
      <div className="mx-auto flex min-h-[calc(100svh-8rem)] max-w-md items-center px-4 pt-24">
        <div className="relative flex w-full flex-col items-center gap-6 rounded-xl border border-rule bg-ink-1 p-6 pt-10 text-center md:p-8 md:pt-12">
          <PegHoles className="absolute left-1/2 top-4 -translate-x-1/2" />
          <div className="flex size-14 items-center justify-center rounded-xl border border-rule bg-ink-0 text-blueline">
            <Terminal className="size-7" aria-hidden />
          </div>

          <div className="flex flex-col gap-1">
            <p className="font-condensed text-sm uppercase tracking-wide text-graphite">Terminal sync</p>
            <h1 className="font-expanded text-2xl font-extrabold">Authorize Ny-CLI</h1>
          </div>

          {!state.signedIn ? (
            <div className="flex w-full flex-col gap-4">
              <p className="text-sm text-graphite">
                Sign in to connect your terminal session with your watchlist and history.
              </p>
              <Link
                href="/signin?returnTo=/cli-login"
                className="press flex h-12 items-center justify-center rounded-md bg-blueline font-medium text-[var(--on-blueline)]"
              >
                Sign in to continue
              </Link>
            </div>
          ) : status === 'success' ? (
            <div className="flex flex-col items-center gap-3">
              <CheckCircle2 className="size-10 text-blueline" aria-hidden />
              <p className="text-base font-medium text-paper">Authorized cleanly.</p>
              <p className="text-sm text-graphite">You can close this tab and return to your terminal.</p>
            </div>
          ) : (
            <div className="flex w-full flex-col gap-4">
              <div className="rounded-lg border border-rule bg-ink-0 p-4 text-left">
                <p className="font-condensed text-xs uppercase tracking-wide text-graphite">Signed in as</p>
                <p className="mt-0.5 text-base font-medium text-paper">{state.user.name}</p>
                {state.user.email ? <p className="text-sm text-graphite">{state.user.email}</p> : null}
              </div>

              <div className="flex items-start gap-2 rounded-md border border-rule bg-ink-0 p-3 text-left text-xs leading-relaxed text-graphite">
                <Info className="mt-0.5 size-4 shrink-0 text-blueline" aria-hidden />
                <span>
                  If Ny-CLI is <strong className="text-paper">already signed in</strong> with this same account, your watch history syncs automatically through Cloud Firestore — you do not need to run localhost authorization again.
                </span>
              </div>

              {status === 'error' ? (
                <div className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-left text-sm text-paper">
                  <div className="flex items-start gap-2">
                    <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                    <span>{errorMsg}</span>
                  </div>
                  <p className="pl-6 text-xs text-graphite">
                    If you are actively running the Ny-CLI login prompt on HTTPS, allow your browser&apos;s Local Network Access prompt or complete sign-in in the tab Ny-CLI opened directly.
                  </p>
                </div>
              ) : null}

              <div className="flex gap-2">
                <Link
                  href="/library"
                  className="press flex h-11 flex-1 items-center justify-center rounded-md border border-rule bg-ink-0 text-sm text-paper hover:border-blueline"
                >
                  Open library
                </Link>
                <button
                  type="button"
                  disabled={status === 'authorizing'}
                  onClick={() => void handleAuthorize()}
                  className="press flex h-11 flex-1 items-center justify-center rounded-md bg-blueline text-sm font-medium text-[var(--on-blueline)] disabled:opacity-50"
                >
                  {status === 'authorizing' ? 'Authorizing...' : 'Authorize'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </PageTransition>
  )
}
