'use client'

import Link from 'next/link'
import { useState } from 'react'
import { CheckCircle2, Terminal, XCircle } from 'lucide-react'
import { PegHoles } from '@/components/cel/motifs'
import { PageTransition } from '@/components/shell/page-transition'
import { getFirebaseClient } from '@/lib/firebase'
import { useUserState } from '@/lib/user-store'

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
      const candidatePorts =
        requestedPort && /^(8080|4000)$/.test(requestedPort) ? [requestedPort] : ['8080', '4000']

      const fbClient = await getFirebaseClient()
      const idToken = await fbClient?.auth.currentUser?.getIdToken().catch(() => undefined)
      const payload = JSON.stringify({
        token: state.user.uid || state.user.email || 'local-session',
        ...(idToken ? { idToken } : {}),
        ...(oauthState ? { state: oauthState } : {}),
        username: state.user.name,
      })

      let delivered = false
      for (const port of candidatePorts) {
        try {
          const res = await fetch(`http://localhost:${port}/callback`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
          })
          if (res.ok) {
            delivered = true
            break
          }
        } catch {
          // Try next loopback port
        }
      }

      if (!delivered) {
        throw new Error('Could not reach Ny-CLI on localhost. Ensure the terminal command is running.')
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

              <p className="text-sm text-graphite">
                Ny-CLI is requesting permission to sync watch progress and history with your account.
              </p>

              {status === 'error' ? (
                <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-left text-sm text-paper">
                  <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                  <span>{errorMsg}</span>
                </div>
              ) : null}

              <div className="flex gap-2">
                <Link
                  href="/"
                  className="press flex h-11 flex-1 items-center justify-center rounded-md border border-rule bg-ink-0 text-sm text-paper hover:border-blueline"
                >
                  Cancel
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
