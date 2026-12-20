import { resolveMx } from 'node:dns/promises'
import { NextRequest, NextResponse } from 'next/server'
import { parseEnvList, validateEmailPolicy } from '@/lib/email-guard'
import { checkRateLimit, getClientIp } from '@/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const ALLOWED_ACTIONS = new Set(['signin', 'signup', 'reset'])
const DEFAULT_PROD_HOSTNAMES = ['www.nyanime.qd.je', 'nyanime.qd.je', 'nyanime-v2.vercel.app']
const DEV_HOSTNAMES = ['localhost', '127.0.0.1']

async function hasValidMx(domain: string): Promise<'valid' | 'missing' | 'unknown'> {
  try {
    const records = await Promise.race([
      resolveMx(domain),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('DNS_TIMEOUT')), 2500)),
    ])
    return Array.isArray(records) && records.length > 0 ? 'valid' : 'missing'
  } catch (err) {
    const code = (err as { code?: string })?.code
    if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'ESERVFAIL') {
      return code === 'ESERVFAIL' ? 'unknown' : 'missing'
    }
    return 'unknown'
  }
}

async function verifyTurnstileToken({
  token,
  expectedAction,
  clientIp,
}: {
  token: unknown
  expectedAction: string
  clientIp: string
}): Promise<{ ok: true } | { ok: false; reason: string }> {
  const secret = process.env.TURNSTILE_SECRET?.trim()
  if (!secret) return { ok: true }

  const configuredHosts = parseEnvList(process.env.TURNSTILE_HOSTNAMES)
  const expectedHostnames = new Set(
    configuredHosts.length > 0
      ? configuredHosts
      : process.env.NODE_ENV === 'production'
        ? DEFAULT_PROD_HOSTNAMES
        : [...DEFAULT_PROD_HOSTNAMES, ...DEV_HOSTNAMES],
  )

  if (typeof token !== 'string' || token.length === 0 || token.length > 2048 || expectedHostnames.size === 0) {
    return { ok: false, reason: 'Please complete the human verification challenge.' }
  }

  let result: { success?: boolean; action?: string; hostname?: string }
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        secret,
        response: token,
        ...(clientIp !== 'unknown' ? { remoteip: clientIp } : {}),
      }),
    })
    if (!r.ok) {
      return { ok: false, reason: 'Verification service unavailable. Please try again.' }
    }
    result = (await r.json()) as { success?: boolean; action?: string; hostname?: string }
  } catch {
    // Fail closed on network errors or non-JSON responses
    return { ok: false, reason: 'Unable to verify challenge. Please try again.' }
  }

  if (
    !result.success ||
    (result.action && result.action !== expectedAction) ||
    !result.hostname ||
    !expectedHostnames.has(result.hostname.toLowerCase())
  ) {
    return { ok: false, reason: 'Verification failed. Please retry the challenge.' }
  }

  return { ok: true }
}

export async function POST(req: NextRequest) {
  const ip = getClientIp(req)
  const body = (await req.json().catch(() => ({}))) as {
    email?: unknown
    action?: unknown
    turnstileToken?: unknown
    website?: unknown
    elapsedMs?: unknown
  }

  // 1. Honeypot check (hidden field only bots populate)
  if (typeof body.website === 'string' && body.website.trim().length > 0) {
    return NextResponse.json({ ok: false, error: 'Request rejected.' }, { status: 400 })
  }

  // 2. Minimum form dwell-time check (rejects instant automated submits)
  const elapsedMs = typeof body.elapsedMs === 'number' ? body.elapsedMs : null
  if (elapsedMs !== null && Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < 800) {
    return NextResponse.json(
      { ok: false, error: 'Please wait a moment before submitting.' },
      { status: 400 },
    )
  }

  const rawAction = typeof body.action === 'string' ? body.action.trim().toLowerCase() : 'signin'
  const action = ALLOWED_ACTIONS.has(rawAction) ? rawAction : 'signin'

  // 3. Per-IP sliding-window rate limit
  const ipLimit = checkRateLimit(`auth:ip:${ip}`, { max: 8, windowMs: 5 * 60 * 1000 })
  if (!ipLimit.allowed) {
    return NextResponse.json(
      { ok: false, error: `Too many attempts. Try again in ${ipLimit.retryAfterSec}s.` },
      { status: 429, headers: { 'Retry-After': String(ipLimit.retryAfterSec) } },
    )
  }

  // 4. Email policy check (format, explicit blocklist, Gmail alias canonicalization, disposable domains)
  const emailCheck = validateEmailPolicy(body.email, {
    blockedEmails: parseEnvList(process.env.BLOCKED_EMAILS),
    blockedDomains: parseEnvList(process.env.BLOCKED_EMAIL_DOMAINS),
  })
  if (!emailCheck.ok) {
    const status =
      emailCheck.code === 'blocked_email' || emailCheck.code === 'disposable_domain' ? 403 : 400
    return NextResponse.json(
      { ok: false, code: emailCheck.code, error: emailCheck.reason },
      { status },
    )
  }

  // 5. Per-email sliding-window rate limit
  const emailLimit = checkRateLimit(`auth:email:${emailCheck.canonical}`, {
    max: 5,
    windowMs: 10 * 60 * 1000,
  })
  if (!emailLimit.allowed) {
    return NextResponse.json(
      { ok: false, error: `Too many attempts for this email. Try again in ${emailLimit.retryAfterSec}s.` },
      { status: 429, headers: { 'Retry-After': String(emailLimit.retryAfterSec) } },
    )
  }

  // 6. Optional Cloudflare Turnstile verification (active whenever TURNSTILE_SECRET is set)
  const turnstile = await verifyTurnstileToken({
    token: body.turnstileToken,
    expectedAction: action,
    clientIp: ip,
  })
  if (!turnstile.ok) {
    return NextResponse.json({ ok: false, code: 'turnstile_failed', error: turnstile.reason }, { status: 403 })
  }

  // 7. DNS MX check (reject domains that cannot receive mail; fail open on transient DNS outage)
  const mxStatus = await hasValidMx(emailCheck.domain)
  if (mxStatus === 'missing') {
    return NextResponse.json(
      { ok: false, code: 'invalid_domain', error: 'That email domain does not appear to accept email.' },
      { status: 400 },
    )
  }

  return NextResponse.json({ ok: true })
}
