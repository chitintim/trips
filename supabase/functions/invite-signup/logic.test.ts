import { assertEquals } from 'jsr:@std/assert@1'
import { invitationProblem, isBadEmailError, isEmailExistsError, isMultiUse, normaliseCode, parseRequest, type InvitationRow } from './logic.ts'

const NOW = new Date('2026-12-22T10:00:00Z')
const row = (o: Partial<InvitationRow> = {}): InvitationRow => ({ id: 'i1', trip_id: 't1', max_uses: null, current_uses: 0, expires_at: '2026-12-29T00:00:00Z', used_by: null, status: 'active', ...o })

Deno.test('single-use admin code: usable, used, expired', () => {
  assertEquals(invitationProblem(row(), NOW), null)
  assertEquals(invitationProblem(row({ used_by: 'u1', current_uses: 1 }), NOW), 'used')
  assertEquals(invitationProblem(row({ expires_at: '2026-12-21T00:00:00Z' }), NOW), 'expired')
  assertEquals(invitationProblem(row({ expires_at: null }), NOW), null)
  assertEquals(invitationProblem(null, NOW), 'invalid_code')
})

Deno.test('multi-use link: counts uses, ignores used_by, revoked wins', () => {
  assertEquals(invitationProblem(row({ max_uses: 10, current_uses: 3, used_by: 'u1' }), NOW), null)
  assertEquals(invitationProblem(row({ max_uses: 10, current_uses: 10 }), NOW), 'used')
  assertEquals(invitationProblem(row({ max_uses: 10, revoked_at: '2026-12-20T00:00:00Z' }), NOW), 'revoked')
  assertEquals(invitationProblem(row({ max_uses: 10, status: 'revoked' }), NOW), 'revoked')
  assertEquals(invitationProblem(row({ max_uses: 10, expires_at: '2026-12-01T00:00:00Z' }), NOW), 'expired')
})

Deno.test('tolerates absent multi-use columns', () => {
  assertEquals(invitationProblem({ id: 'i', trip_id: null }, NOW), null)
})

Deno.test('codes are normalised', () => {
  assertEquals(normaliseCode(' abcd1234 '), 'ABCD1234')
  for (const bad of [null, 5, '', 'abc', 'a b c d', 'x'.repeat(65), "AB'CD"]) assertEquals(normaliseCode(bad), null)
})

Deno.test('parseRequest', () => {
  assertEquals(parseRequest({ action: 'check', code: 'abcd' }), { ok: true, value: { action: 'check', code: 'ABCD' } })
  const good = { action: 'signup', code: 'abcd', email: ' Me@Example.com ', first_name: ' A ', last_name: 'B' }
  assertEquals(parseRequest(good), { ok: true, value: { action: 'signup', code: 'ABCD', email: 'me@example.com', firstName: 'A', lastName: 'B', avatarData: null } })
  assertEquals(parseRequest({ ...good, email: 'nope' }), { ok: false, code: 'bad_email' })
  assertEquals(parseRequest({ ...good, last_name: '  ' }), { ok: false, code: 'bad_details' })
  assertEquals(parseRequest({ ...good, avatar_data: 'x' }), { ok: false, code: 'bad_details' })
  assertEquals(parseRequest({ ...good, avatar_data: { blob: 'x'.repeat(3000) } }), { ok: false, code: 'bad_details' })
  assertEquals(parseRequest({ ...good, code: '!' }), { ok: false, code: 'invalid_code' })
  assertEquals(parseRequest({ action: 'drop', code: 'abcd' }), { ok: false, code: 'bad_details' })
  assertEquals(parseRequest(null), { ok: false, code: 'bad_details' })
})

Deno.test('error classification', () => {
  assertEquals(isEmailExistsError({ code: 'email_exists' }), true)
  assertEquals(isEmailExistsError({ message: 'A user with this email address has already been registered' }), true)
  assertEquals(isEmailExistsError({ code: 'weak' }), false)
  assertEquals(isBadEmailError({ code: 'email_address_invalid' }), true)
  assertEquals(isBadEmailError(null), false)
})

Deno.test('an organiser link with a limit of one person is judged by its use count, not as a personal code', () => {
  const now = new Date('2027-01-01T00:00:00Z')
  const link = { id: 'i', trip_id: 't', multi_use: true, max_uses: 1, current_uses: 0, used_by: null }
  assertEquals(isMultiUse(link), true)
  assertEquals(invitationProblem(link, now), null)
  assertEquals(invitationProblem({ ...link, current_uses: 1, expires_at: '2026-12-31T00:00:00Z' }, now), 'used')
})
