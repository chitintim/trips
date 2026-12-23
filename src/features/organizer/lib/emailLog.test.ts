import { describe, it, expect } from 'vitest'
import { emailLogStatus, wasSent } from './emailLog'
import { computeActionGaps, escalatedUserIds, lastRemindedByUser } from './blockers'
import { pickLeftoverNotices } from './useLeftoverNotices'
import type { EmailLogRow } from './emailLog'

describe('wasSent / emailLogStatus', () => {
  it('counts sent rows and old rows that went by email; not skipped, failed or pending', () => {
    expect(wasSent({ status: 'sent', channel: 'email' })).toBe(true)
    expect(wasSent({ status: null, channel: 'email' })).toBe(true)
    expect(wasSent({ status: undefined, channel: 'skipped' })).toBe(false)
    expect(wasSent({ status: 'failed', channel: 'email' })).toBe(false)
    expect(wasSent({ status: 'pending', channel: 'email' })).toBe(false)
  })

  it('gives each status its own plain words', () => {
    expect(emailLogStatus({ status: 'sent', channel: 'email', detail: null }).label).toBe('Sent')
    expect(emailLogStatus({ status: 'pending', channel: 'email', detail: null }).label).toBe('Sending')
    const retry = emailLogStatus({ status: 'failed', channel: 'email', detail: 'send_failed' })
    expect(retry.label).toBe('Will retry')
    expect(retry.notSent).toBe(false)
    const refused = emailLogStatus({ status: 'failed', channel: 'email', detail: 'permanent:422' })
    expect(refused).toMatchObject({ label: 'Not sent', reason: 'The address was refused', notSent: true })
    expect(emailLogStatus({ status: 'skipped', channel: 'skipped', detail: 'opted_out' }).reason).toBe('They turned reminder emails off')
    expect(emailLogStatus({ status: 'skipped', channel: 'skipped', detail: 'muted' }).reason).toBe('They muted this trip')
    expect(emailLogStatus({ status: 'skipped', channel: 'skipped', detail: 'no_provider' }).reason).toBe("Email isn't set up yet")
    expect(emailLogStatus({ status: null, channel: 'skipped', detail: null }).notSent).toBe(true)
  })
})

describe('reminder counts ignore emails that did not go out', () => {
  const row = (over: Record<string, unknown>) => ({ user_id: 'u1', kind: 'unvoted_poll', entity_id: 'e1', sent_at: '2026-07-01T08:00:00Z', channel: 'email', ...over })
  it('escalates only on sent rows, and never on the daily lock rows', () => {
    const failed = [row({ status: 'failed' }), row({ status: 'failed' }), row({ status: 'failed' })]
    expect(escalatedUserIds(failed, 3).size).toBe(0)
    const sent = [row({ status: 'sent' }), row({}), row({ status: 'sent' })]
    expect(escalatedUserIds(sent, 3).has('u1')).toBe(true)
    const locks = [1, 2, 3].map(() => row({ kind: 'digest', entity_id: null, status: 'sent' }))
    expect(escalatedUserIds(locks, 3).size).toBe(0)
  })
  it('last reminded skips skipped rows', () => {
    const m = lastRemindedByUser([row({ sent_at: '2026-07-02T00:00:00Z', channel: 'skipped', status: 'skipped' }), row({ sent_at: '2026-07-01T00:00:00Z', status: 'sent' })])
    expect(m.get('u1')).toBe('2026-07-01T08:00:00Z'.replace('08:00', '00:00'))
  })
})

describe('computeActionGaps', () => {
  const base = { deadline_kind: 'fixed', completed_at: null, assigned_to: null, who_mode: 'anyone' }
  const people = [{ user_id: 'a', confirmation_status: 'confirmed' }, { user_id: 'b', confirmation_status: 'declined' }]
  it('lists unclaimed Anyone to-dos due within 2 days or overdue, and nothing further out', () => {
    const gaps = computeActionGaps(
      [
        { ...base, id: '1', title: 'Book flights', due_date: '2026-12-22' },
        { ...base, id: '2', title: 'Overdue one', due_date: '2026-12-18' },
        { ...base, id: '3', title: 'Later', due_date: '2026-12-30' },
        { ...base, id: '4', title: 'No date', due_date: null },
        { ...base, id: '5', title: 'Done', due_date: '2026-12-21', completed_at: '2026-12-20T10:00:00Z' },
      ],
      people,
      '2026-12-21',
      null
    )
    expect(gaps.map((g) => [g.actionId, g.kind, g.overdue])).toEqual([['2', 'up_for_grabs', true], ['1', 'up_for_grabs', false]])
  })
  it('lists to-dos assigned to someone who left or declined, with or without a date', () => {
    const gaps = computeActionGaps(
      [
        { ...base, id: '1', title: 'Gone', assigned_to: 'z', who_mode: 'someone', due_date: null },
        { ...base, id: '2', title: 'Declined', assigned_to: 'b', who_mode: 'someone', due_date: '2026-12-10' },
        { ...base, id: '3', title: 'Fine', assigned_to: 'a', who_mode: 'someone', due_date: '2026-12-10' },
      ],
      people,
      '2026-12-21',
      null
    )
    expect(gaps.map((g) => [g.actionId, g.kind])).toEqual([['2', 'assignee_left'], ['1', 'assignee_left']])
  })
  it('reads "before the trip" deadlines from the trip start', () => {
    const gaps = computeActionGaps([{ ...base, id: '1', title: 'Visa', deadline_kind: 'before_trip', due_date: null }], people, '2026-12-21', '2026-12-22')
    expect(gaps).toHaveLength(1)
  })
})

describe('pickLeftoverNotices', () => {
  const r = (over: Partial<EmailLogRow>): EmailLogRow => ({
    id: 'n', trip_id: 't', user_id: 'u', kind: 'receipt_result', entity_type: 'expense', entity_id: 'x1', channel: 'email', dedupe_key: 'k', sent_at: '2026-12-20T10:00:00Z', status: 'sent', ...over,
  })
  const now = new Date('2026-12-21T12:00:00Z')
  it('keeps the newest sent result per receipt from the last 7 days', () => {
    const out = pickLeftoverNotices(
      [r({ id: 'old', sent_at: '2026-12-19T10:00:00Z' }), r({ id: 'new' }), r({ id: 'ancient', entity_id: 'x2', sent_at: '2026-12-01T10:00:00Z' }), r({ id: 'fail', entity_id: 'x3', status: 'failed' }), r({ id: 'other', kind: 'digest', entity_id: 'x4' })],
      now
    )
    expect(out.map((o) => o.id)).toEqual(['new'])
  })
})

describe('the server’s newer skip reasons', () => {
  it.each([
    ['personal_off', 'They turned these emails off'],
    ['no_email', 'They have no email address'],
    ['not_joined', 'They haven’t joined the trip yet'],
  ])('%s', (detail, words) => {
    expect(emailLogStatus({ status: 'skipped', channel: 'skipped', detail }).reason).toBe(words)
  })
})
