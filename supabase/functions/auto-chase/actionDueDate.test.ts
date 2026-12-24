/**
 * Unit tests for the to-do due-date helpers. `today` is a calendar date on the trip's own clock (tripToday), so no test here depends on a clock.
 * Run with: deno test supabase/functions/auto-chase/actionDueDate.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { tripToday } from '../_shared/time/tripToday.ts'
import { actionDueChipLabel, actionReminderStage, daysUntilDue, effectiveActionDueDate, isActionOverdue } from './actionDueDate.ts'

Deno.test('effectiveActionDueDate: fixed uses due_date, before_trip uses the start date, nothing to chase against is null', () => {
  assertEquals(effectiveActionDueDate({ deadline_kind: 'fixed', due_date: '2026-08-01', tripStartDate: '2026-09-01' }), '2026-08-01')
  assertEquals(effectiveActionDueDate({ deadline_kind: 'before_trip', due_date: null, tripStartDate: '2026-09-01' }), '2026-09-01')
  assertEquals(effectiveActionDueDate({ deadline_kind: 'before_trip', due_date: null, tripStartDate: null }), null)
  assertEquals(effectiveActionDueDate({ deadline_kind: 'fixed', due_date: 'soon', tripStartDate: null }), null)
})

Deno.test('isActionOverdue: only once the due day is over', () => {
  assert(isActionOverdue('2026-07-10', '2026-07-19'))
  assert(!isActionOverdue('2026-07-21', '2026-07-19'))
  assert(!isActionOverdue('2026-07-19', '2026-07-19'))
  assert(isActionOverdue('2026-07-19', '2026-07-20'))
})

Deno.test('actionReminderStage: the ladder in calendar days', () => {
  assertEquals(actionReminderStage('2026-07-29', '2026-07-19'), null)
  assertEquals(actionReminderStage('2026-07-29', '2026-07-21'), null) // 8 days out
  assertEquals(actionReminderStage('2026-07-29', '2026-07-22'), 'd7') // 7 days out
  assertEquals(actionReminderStage('2026-07-29', '2026-07-27'), 'd7') // 2 days out
  assertEquals(actionReminderStage('2026-07-29', '2026-07-28'), 'd1') // tomorrow
  assertEquals(actionReminderStage('2026-07-29', '2026-07-29'), 'd1') // today
  assertEquals(actionReminderStage('2026-07-29', '2026-07-30'), 'overdue')
  assertEquals(actionReminderStage('not-a-date', '2026-07-30'), null)
})

Deno.test('actionDueChipLabel: one label per horizon, matching the ladder', () => {
  assertEquals(actionDueChipLabel('2026-07-22', '2026-07-22'), 'Due today')
  assertEquals(actionDueChipLabel('2026-07-23', '2026-07-22'), 'Due tomorrow')
  assertEquals(actionDueChipLabel('2026-07-29', '2026-07-22'), 'Due in 7 days')
  assertEquals(actionDueChipLabel('2026-07-21', '2026-07-22'), 'Was due 21 Jul')
})

Deno.test('the day is the trip\'s day: 01:00 Saturday in Hong Kong is still Friday in London, so a Friday to-do is not yet overdue there', () => {
  const now = new Date('2026-07-17T17:00:00Z') // Sat 18 Jul 01:00 in Hong Kong, Fri 17 Jul 18:00 in London
  assertEquals(daysUntilDue('2026-07-17', tripToday({ time_zone: 'Asia/Hong_Kong' }, now)), -1)
  assertEquals(actionReminderStage('2026-07-17', tripToday({ time_zone: 'Asia/Hong_Kong' }, now)), 'overdue')
  assertEquals(actionReminderStage('2026-07-17', tripToday({ time_zone: null }, now)), 'd1')
})
