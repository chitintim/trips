import { assert, assertEquals } from 'jsr:@std/assert@1'
import { EmailSendError } from '../_shared/emailSender.ts'
import { claimNotification, finishNotification, giveUpOldAttempts, isPermanentFailure, isSentRow, PENDING_STALE_MS, redact, sendSafely } from './send.ts'
import { FakeDb, FakeSender } from './testing.ts'

const NOW = new Date('2026-12-22T08:00:00Z')
const input = (key = 'k1') => ({ trip_id: 't', user_id: 'u', kind: 'unvoted_poll', entity_type: 'planning_section', entity_id: 'e', dedupe_key: key, title: 'A question' })

Deno.test('isSentRow: only rows that went out count; old rows (no status) count unless logged as skipped', () => {
  assert(isSentRow({ status: 'sent', channel: 'email' }))
  assert(isSentRow({ status: null, channel: 'email' }))
  assert(isSentRow({ status: undefined, channel: undefined }))
  assert(!isSentRow({ status: null, channel: 'skipped' }))
  for (const s of ['pending', 'failed', 'skipped']) assert(!isSentRow({ status: s, channel: 'email' }), s)
  assert(isPermanentFailure({ status: 'failed', detail: 'permanent:422' }))
  assert(!isPermanentFailure({ status: 'failed', detail: 'send_failed' }))
})

Deno.test('claim: the first caller wins, a second sees it in flight, a finished one is not claimed again', async () => {
  const db = new FakeDb()
  const a = await claimNotification(db, input(), NOW)
  assert(a.claimed)
  const b = await claimNotification(db, input(), NOW)
  assertEquals(b, { claimed: false, reason: 'in_flight' })
  if (a.claimed) await finishNotification(db, a.id, { status: 'sent', now: NOW })
  assertEquals(await claimNotification(db, input(), NOW), { claimed: false, reason: 'sent' })
  // while pending, failed or skipped a row's channel stays 'skipped': an older copy of the Emails panel never shows it as sent
  const c = await claimNotification(db, input('k2'), NOW)
  assertEquals(db.rows('notifications').find((r) => r.dedupe_key === 'k2')?.channel, 'skipped')
  if (c.claimed) await finishNotification(db, c.id, { status: 'sent', now: NOW })
  assertEquals(db.rows('notifications').find((r) => r.dedupe_key === 'k2')?.channel, 'email')
})

Deno.test('claim: two claims at the same moment, exactly one wins', async () => {
  const db = new FakeDb()
  const [x, y] = await Promise.all([claimNotification(db, input(), NOW), claimNotification(db, input(), NOW)])
  assertEquals([x.claimed, y.claimed].filter(Boolean).length, 1)
})

Deno.test('claim: a failed row is taken over for a retry (and then belongs to one caller only), a permanent failure is not', async () => {
  const db = new FakeDb()
  const first = await claimNotification(db, input(), NOW)
  if (first.claimed) await finishNotification(db, first.id, { status: 'failed', detail: 'send_failed', now: NOW })
  const [x, y] = await Promise.all([claimNotification(db, input(), NOW), claimNotification(db, input(), NOW)])
  assertEquals([x.claimed, y.claimed].filter(Boolean).length, 1)
  const p = await claimNotification(db, input('perm'), NOW)
  if (p.claimed) await finishNotification(db, p.id, { status: 'failed', detail: 'permanent:422', now: NOW })
  assertEquals(await claimNotification(db, input('perm'), NOW), { claimed: false, reason: 'permanent' })
})

Deno.test('claim: a pending row older than 15 minutes (the run died) can be taken over; a fresh one cannot', async () => {
  const db = new FakeDb()
  await claimNotification(db, input(), NOW)
  assertEquals(await claimNotification(db, input(), new Date(NOW.getTime() + PENDING_STALE_MS - 1000)), { claimed: false, reason: 'in_flight' })
  const later = await claimNotification(db, input(), new Date(NOW.getTime() + PENDING_STALE_MS + 1000))
  assert(later.claimed && later.reclaimed)
})

Deno.test('claim: a skipped row stays skipped unless the caller says it may be reclaimed; an old row without a status that was logged as skipped can be', async () => {
  const db = new FakeDb()
  const c = await claimNotification(db, input(), NOW)
  if (c.claimed) await finishNotification(db, c.id, { status: 'skipped', detail: 'opted_out', now: NOW })
  assertEquals(await claimNotification(db, input(), NOW), { claimed: false, reason: 'skipped_final' })
  assert((await claimNotification(db, input(), NOW, { reclaimSkipped: true })).claimed)
  db.rows('notifications').push({ id: 'old', dedupe_key: 'legacy', channel: 'skipped', status: null, sent_at: '2026-07-01T00:00:00Z' })
  assert((await claimNotification(db, input('legacy'), NOW)).claimed)
})

Deno.test('giveUpOldAttempts closes off rows that sat pending or failed for a day', async () => {
  const db = new FakeDb({ notifications: [
    { id: '1', dedupe_key: 'a', status: 'failed', sent_at: '2026-12-20T00:00:00Z' },
    { id: '2', dedupe_key: 'b', status: 'pending', sent_at: '2026-12-20T00:00:00Z' },
    { id: '3', dedupe_key: 'c', status: 'failed', sent_at: '2026-12-22T07:00:00Z' },
  ] })
  await giveUpOldAttempts(db, NOW)
  assertEquals(db.rows('notifications').map((r) => r.status), ['skipped', 'skipped', 'failed'])
})

Deno.test('sendSafely never throws, never leaks an address, and marks refusals permanent', async () => {
  const s = new FakeSender()
  s.failNext = 1
  assertEquals(await sendSafely(s, { toEmail: 'a@b.test', subject: 's', text: 't' }), { ok: false, retryable: true, detail: 'send_failed' })
  s.failNext = 1
  s.failure = new EmailSendError('resend', 422, false)
  assertEquals(await sendSafely(s, { toEmail: 'a@b.test', subject: 's', text: 't' }), { ok: false, retryable: false, detail: 'permanent:422' })
  s.failNext = 1
  s.failure = new Error('boom for sam@example.com') as EmailSendError
  const r = await sendSafely(s, { toEmail: 'a@b.test', subject: 's', text: 't' })
  assertEquals(r.ok, false)
  assertEquals(redact('failed for sam@example.com today'), 'failed for [address] today')
})
