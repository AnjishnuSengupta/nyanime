import assert from 'node:assert/strict'
import test from 'node:test'
import { validateCommentSpam } from '../../lib/comment-guard.ts'
import {
  canonicalizeEmail,
  isBlockedEmail,
  validateEmailPolicy,
} from '../../lib/email-guard.ts'
import { checkRateLimit, resetRateLimitBuckets } from '../../lib/rate-limit.ts'

test('blocks all explicitly banned email addresses including case and Gmail alias variants', () => {
  const banned = [
    'nycli@traindeer.eu',
    'NYCLI@TrainDeer.EU',
    '  nycli@traindeer.eu  ',
    'mwheeler394@lsr7.net',
    'MWheeler394@LSR7.net',
    'testing29500@gmail.com',
    'testing.29500@gmail.com',
    't.e.s.t.i.n.g.29500+spam@gmail.com',
    'testing29500+nyanime@googlemail.com',
  ]
  for (const email of banned) {
    const res = validateEmailPolicy(email)
    assert.equal(res.ok, false, `Expected ${email} to be blocked`)
    assert.equal(isBlockedEmail(email), true)
  }
})

test('blocks disposable domains and subdomains while keeping legitimate emails working', () => {
  assert.equal(validateEmailPolicy('bot@traindeer.eu').ok, false)
  assert.equal(validateEmailPolicy('foo@sub.traindeer.eu').ok, false)
  assert.equal(validateEmailPolicy('abc@mailinator.com').ok, false)
  assert.equal(validateEmailPolicy('xyz@yopmail.com').ok, false)
  assert.equal(validateEmailPolicy('temp@10minutemail.com').ok, false)
  assert.equal(validateEmailPolicy('test@example.com').ok, false)

  // Only specific mwheeler394@lsr7.net is blocked, not the whole school domain
  assert.equal(validateEmailPolicy('student@lsr7.net').ok, true)
  assert.equal(validateEmailPolicy('real.user+anime@gmail.com').ok, true)
  assert.equal(validateEmailPolicy('viewer@proton.me').ok, true)
  assert.equal(validateEmailPolicy('dev@company.io').ok, true)
})

test('canonicalizeEmail strips Gmail dots and +tags only for gmail/googlemail', () => {
  assert.equal(canonicalizeEmail('Testing.29500+tag@gmail.com'), 'testing29500@gmail.com')
  assert.equal(canonicalizeEmail('Testing.29500@googlemail.com'), 'testing29500@gmail.com')
  assert.equal(canonicalizeEmail('first.last+tag@company.io'), 'first.last+tag@company.io')
})

test('rejects malformed email formats', () => {
  const invalid = [
    '',
    'notanemail',
    'a@b',
    'a@b.c',
    'bad..dots@gmail.com',
    '.leading@gmail.com',
    'trailing.@gmail.com',
    'has space@gmail.com',
    'a'.repeat(250) + '@gmail.com',
  ]
  for (const email of invalid) {
    assert.equal(validateEmailPolicy(email).ok, false, `Expected '${email}' to fail`)
  }
})

test('supports extra env-provided blocked emails and domains', () => {
  const extra = { blockedEmails: ['spammer@outlook.com'], blockedDomains: ['evil-mail.xyz'] }
  assert.equal(validateEmailPolicy('spammer@outlook.com', extra).ok, false)
  assert.equal(validateEmailPolicy('anyone@evil-mail.xyz', extra).ok, false)
  assert.equal(validateEmailPolicy('clean@outlook.com', extra).ok, true)
})

test('checkRateLimit enforces sliding window and returns retryAfterSec', () => {
  resetRateLimitBuckets()
  const key = 'test:ip:1.2.3.4'
  assert.equal(checkRateLimit(key, { max: 2, windowMs: 10_000 }, 1000).allowed, true)
  assert.equal(checkRateLimit(key, { max: 2, windowMs: 10_000 }, 2000).allowed, true)
  const blocked = checkRateLimit(key, { max: 2, windowMs: 10_000 }, 3000)
  assert.equal(blocked.allowed, false)
  assert.equal(blocked.retryAfterSec, 8)
  // After window expires, allowed again
  assert.equal(checkRateLimit(key, { max: 2, windowMs: 10_000 }, 11_001).allowed, true)
})

test('validateCommentSpam blocks honeypot, cooldown, duplicate, URL flood, repeated chars, and scam links', () => {
  assert.equal(validateCommentSpam('Great episode!', { honeypot: 'http://spam' }).ok, false)
  assert.equal(validateCommentSpam('   ').ok, false)
  assert.equal(validateCommentSpam('Great episode!').ok, true)
  assert.equal(
    validateCommentSpam('Another comment', { lastPostedAt: 10_000, now: 12_000, cooldownMs: 15_000 }).ok,
    false,
  )
  assert.equal(
    validateCommentSpam('Same text', { lastText: 'same text', lastPostedAt: 0, now: 20_000 }).ok,
    false,
  )
  assert.equal(
    validateCommentSpam('Check https://a.com https://b.com https://c.com').ok,
    false,
  )
  assert.equal(validateCommentSpam('Free nitro join my telegram group').ok, false)
  assert.equal(validateCommentSpam('aaaaaaaaaaaaaaaaaaaa').ok, false)
  assert.equal(validateCommentSpam('Look at this clip https://www.nyanime.qd.je').ok, true)
})
