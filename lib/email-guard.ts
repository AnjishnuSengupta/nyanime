export type EmailValidationCode =
  | 'empty'
  | 'invalid_format'
  | 'too_long'
  | 'blocked_email'
  | 'disposable_domain'
  | 'invalid_domain'

export type EmailValidationResult =
  | { ok: true; normalized: string; canonical: string; domain: string }
  | { ok: false; code: EmailValidationCode; reason: string }

/**
 * Explicitly blocked email addresses (stored in canonical lowercase form).
 * Gmail / Googlemail dot and +tag aliases are canonicalized before matching.
 */
export const BLOCKED_EMAILS: ReadonlySet<string> = new Set([
  'nycli@traindeer.eu',
  'mwheeler394@lsr7.net',
  'testing29500@gmail.com',
])

/**
 * Known disposable, temporary, and spam-associated email domains.
 */
export const BLOCKED_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  // Reported spam domain
  'traindeer.eu',
  // Reserved / invalid / example domains
  'example.com',
  'example.net',
  'example.org',
  'invalid',
  'localhost',
  'local',
  'test',
  'test.com',
  // Common disposable / throwaway providers
  '10minutemail.com',
  '10minutemail.net',
  '10minmail.com',
  '20minutemail.com',
  'burnermail.io',
  'dispostable.com',
  'dropmail.me',
  'emailondeck.com',
  'fakeinbox.com',
  'fakemail.net',
  'getairmail.com',
  'getnada.com',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'harakirimail.com',
  'inboxkitten.com',
  'jetable.org',
  'mailcatch.com',
  'maildrop.cc',
  'mailforspam.com',
  'mailinator.com',
  'mailinator.net',
  'mailinator.org',
  'mailinator2.com',
  'mailnesia.com',
  'mailsac.com',
  'mailtemp.info',
  'mintemail.com',
  'mohmal.com',
  'mytemp.email',
  'nada.email',
  'nowmymail.com',
  'pokemail.net',
  'sharklasers.com',
  'spam4.me',
  'spambox.us',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempemail.net',
  'tempinbox.com',
  'tempmail.com',
  'tempmail.dev',
  'tempmail.net',
  'tempmail.plus',
  'tempmailo.com',
  'tempr.email',
  'throwaway.email',
  'throwawaymail.com',
  'trashmail.at',
  'trashmail.com',
  'trashmail.io',
  'trashmail.me',
  'trashmail.net',
  'wegwerfmail.de',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
])

const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/g
const LOCAL_PART_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

export function normalizeEmail(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFC')
    .replace(ZERO_WIDTH_RE, '')
    .trim()
    .toLowerCase()
}

export function canonicalizeEmail(raw: unknown): string {
  const normalized = normalizeEmail(raw)
  const atIdx = normalized.lastIndexOf('@')
  if (atIdx <= 0 || atIdx === normalized.length - 1) return normalized
  let local = normalized.slice(0, atIdx)
  let domain = normalized.slice(atIdx + 1)

  if (domain === 'googlemail.com') domain = 'gmail.com'
  if (domain === 'gmail.com') {
    const plusIdx = local.indexOf('+')
    if (plusIdx >= 0) local = local.slice(0, plusIdx)
    local = local.replace(/\./g, '')
  }

  return `${local}@${domain}`
}

function isSubdomainOrExact(domain: string, blocked: string): boolean {
  return domain === blocked || domain.endsWith(`.${blocked}`)
}

export function parseEnvList(value?: string): string[] {
  if (!value) return []
  return value
    .split(/[\s,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)
}

export function validateEmailPolicy(
  raw: unknown,
  extra?: { blockedEmails?: Iterable<string>; blockedDomains?: Iterable<string> },
): EmailValidationResult {
  const normalized = normalizeEmail(raw)
  if (!normalized) {
    return { ok: false, code: 'empty', reason: 'Enter an email address.' }
  }
  if (normalized.length > 254) {
    return { ok: false, code: 'too_long', reason: 'Email address is too long.' }
  }
  if (/\s/.test(normalized)) {
    return { ok: false, code: 'invalid_format', reason: 'Enter a valid email address without spaces.' }
  }

  const atParts = normalized.split('@')
  if (atParts.length !== 2) {
    return { ok: false, code: 'invalid_format', reason: 'Enter a valid email address.' }
  }
  const [local, domain] = atParts
  if (
    !local ||
    local.length > 64 ||
    local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    !LOCAL_PART_RE.test(local)
  ) {
    return { ok: false, code: 'invalid_format', reason: 'Enter a valid email address.' }
  }

  if (!domain || domain.length > 253 || domain.includes('..') || !domain.includes('.')) {
    return { ok: false, code: 'invalid_domain', reason: 'Enter an email address with a valid domain.' }
  }
  const labels = domain.split('.')
  const tld = labels[labels.length - 1]
  if (
    labels.some((lbl) => !DOMAIN_LABEL_RE.test(lbl)) ||
    !tld ||
    tld.length < 2 ||
    !/^[a-z]+$/i.test(tld)
  ) {
    return { ok: false, code: 'invalid_domain', reason: 'Enter an email address with a valid domain.' }
  }

  const canonical = canonicalizeEmail(normalized)

  if (BLOCKED_EMAILS.has(normalized) || BLOCKED_EMAILS.has(canonical)) {
    return {
      ok: false,
      code: 'blocked_email',
      reason: 'This email address is not allowed on NyAnime.',
    }
  }

  if (extra?.blockedEmails) {
    for (const item of extra.blockedEmails) {
      const bNorm = normalizeEmail(item)
      const bCanon = canonicalizeEmail(item)
      if (bNorm && (normalized === bNorm || canonical === bCanon)) {
        return {
          ok: false,
          code: 'blocked_email',
          reason: 'This email address is not allowed on NyAnime.',
        }
      }
    }
  }

  for (const blockedDomain of BLOCKED_EMAIL_DOMAINS) {
    if (isSubdomainOrExact(domain, blockedDomain)) {
      return {
        ok: false,
        code: 'disposable_domain',
        reason: 'Disposable or unapproved email domains are not allowed. Use a valid personal email.',
      }
    }
  }

  if (extra?.blockedDomains) {
    for (const rawDomain of extra.blockedDomains) {
      const clean = normalizeEmail(rawDomain).replace(/^\.+/, '')
      if (clean && isSubdomainOrExact(domain, clean)) {
        return {
          ok: false,
          code: 'disposable_domain',
          reason: 'Disposable or unapproved email domains are not allowed. Use a valid personal email.',
        }
      }
    }
  }

  return { ok: true, normalized, canonical, domain }
}

export function isBlockedEmail(raw: unknown): boolean {
  const res = validateEmailPolicy(raw)
  return !res.ok && (res.code === 'blocked_email' || res.code === 'disposable_domain')
}
