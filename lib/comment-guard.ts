export const COMMENT_COOLDOWN_MS = 15_000
export const MAX_COMMENT_LENGTH = 2000
export const MAX_COMMENT_URLS = 2

const URL_RE = /(?:https?:\/\/|www\.)\S+/gi
const REPEATED_CHAR_RE = /(.)\1{15,}/
const SPAM_SIGNATURE_RE =
  /\b(?:free\s+(?:nitro|robux|vbucks|gift\s*card|crypto)|earn\s+\$?\d{3,}\s*(?:\/|per)\s*day|dm\s+me\s+on\s+(?:telegram|whatsapp)|join\s+(?:my\s+)?(?:telegram|crypto)\s+group|bit\.ly\/|tinyurl\.com\/|t\.me\/|wa\.me\/)\b/i

export type CommentValidationResult =
  | { ok: true; text: string }
  | { ok: false; reason: string }

export function validateCommentSpam(
  rawText: unknown,
  opts?: {
    honeypot?: string
    lastText?: string | null
    lastPostedAt?: number | null
    now?: number
    cooldownMs?: number
  },
): CommentValidationResult {
  if (opts?.honeypot && opts.honeypot.trim().length > 0) {
    return { ok: false, reason: 'Unable to submit comment.' }
  }

  const text = String(rawText ?? '').trim()
  if (!text) {
    return { ok: false, reason: 'Comment cannot be empty.' }
  }
  if (text.length > MAX_COMMENT_LENGTH) {
    return { ok: false, reason: `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer.` }
  }

  const now = opts?.now ?? Date.now()
  const cooldownMs = opts?.cooldownMs ?? COMMENT_COOLDOWN_MS
  if (opts?.lastPostedAt && now - opts.lastPostedAt < cooldownMs) {
    const waitSec = Math.max(1, Math.ceil((cooldownMs - (now - opts.lastPostedAt)) / 1000))
    return { ok: false, reason: `Please wait ${waitSec}s before posting again.` }
  }

  const urls = text.match(URL_RE) ?? []
  if (urls.length > MAX_COMMENT_URLS) {
    return { ok: false, reason: `Too many links (maximum ${MAX_COMMENT_URLS} per comment).` }
  }

  if (SPAM_SIGNATURE_RE.test(text)) {
    return { ok: false, reason: 'Comment was flagged as spam.' }
  }

  if (REPEATED_CHAR_RE.test(text)) {
    return { ok: false, reason: 'Please avoid repeating the same character excessively.' }
  }

  if (opts?.lastText && opts.lastText.trim().toLowerCase() === text.toLowerCase()) {
    return { ok: false, reason: 'You already posted that exact comment.' }
  }

  return { ok: true, text }
}
