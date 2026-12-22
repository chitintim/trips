/**
 * Unit tests for chase_settings parsing and the pure gates. Headline cases:
 *  - a trip with chase_settings NULL (or a blob that never mentioned action_reminders) still gets the to-do ladder: it is opt-OUT, unlike the summary;
 *  - `paused` is the one switch over everything;
 *  - quiet hours are about an HOUR of the recipient's own clock (the caller reads the clock; this file never does);
 *  - NEW_TRIP_CHASE_SETTINGS equals the column default the reminder cut-over sets.
 * Run with: deno test supabase/functions/_shared/chaseSettings.test.ts
 */
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1'
import { readFileSync } from 'node:fs'
import { actionRemindersOn, DEFAULT_SETTINGS, hourInQuietHours, NEW_TRIP_CHASE_SETTINGS, parseChaseSettings, remindersPaused, summaryRemindersOn } from './chaseSettings.ts'

Deno.test('parseChaseSettings: null settings default action_reminders to true and the summary to off', () => {
  const s = parseChaseSettings(null)
  assertEquals([s.action_reminders, s.enabled, s.paused], [true, false, false])
  assertEquals(parseChaseSettings('nope'), DEFAULT_SETTINGS)
  assertEquals(parseChaseSettings([1]), DEFAULT_SETTINGS)
})

Deno.test('parseChaseSettings: a blob with no action_reminders key keeps the ladder on, independent of enabled; explicit false is honoured; junk falls back', () => {
  assertEquals(parseChaseSettings({ enabled: true, delay_hours: 24 }).action_reminders, true)
  assertEquals(parseChaseSettings({ action_reminders: false }).action_reminders, false)
  assertEquals(parseChaseSettings({ action_reminders: true, enabled: false }).action_reminders, true)
  assertEquals(parseChaseSettings({ action_reminders: 'nope' }).action_reminders, true)
})

Deno.test('parseChaseSettings: numbers are sanity-checked (a negative wait or a zero cap falls back to the default)', () => {
  const s = parseChaseSettings({ delay_hours: -5, max_reminders: 0, quiet_hours: { start: 25, end: 8 } })
  assertEquals([s.delay_hours, s.max_reminders, s.quiet_hours], [48, 3, null])
  assertEquals(parseChaseSettings({ delay_hours: 0, max_reminders: 5, quiet_hours: { start: 22, end: 8 } }).quiet_hours, { start: 22, end: 8 })
})

Deno.test('the switches: summary needs enabled and not paused; the ladder needs action_reminders and not paused', () => {
  const on = parseChaseSettings({ enabled: true })
  assert(summaryRemindersOn(on) && actionRemindersOn(on))
  const paused = parseChaseSettings({ enabled: true, paused: true })
  assertFalse(summaryRemindersOn(paused))
  assertFalse(actionRemindersOn(paused))
  assert(remindersPaused({ paused: true }) && !remindersPaused(null) && !remindersPaused({ paused: 'yes' }))
  assertFalse(summaryRemindersOn(parseChaseSettings(null)))
  assert(actionRemindersOn(parseChaseSettings(null)))
  assertFalse(actionRemindersOn(parseChaseSettings({ action_reminders: false })))
})

Deno.test('hourInQuietHours: a window that wraps midnight, one that does not, none, and an empty one', () => {
  const night = parseChaseSettings({ quiet_hours: { start: 22, end: 8 } })
  for (const [h, quiet] of [[21, false], [22, true], [23, true], [0, true], [7, true], [8, false], [12, false]] as const) assertEquals(hourInQuietHours(night, h), quiet, String(h))
  const day = parseChaseSettings({ quiet_hours: { start: 9, end: 12 } })
  assertEquals([8, 9, 11, 12].map((h) => hourInQuietHours(day, h)), [false, true, true, false])
  assertFalse(hourInQuietHours(parseChaseSettings(null), 3))
  assertFalse(hourInQuietHours(parseChaseSettings({ quiet_hours: { start: 6, end: 6 } }), 6))
})

Deno.test('new trips: reminders on, the to-do ladder on, automatic decisions OFF, and the value equals the cut-over column default', () => {
  assertEquals(NEW_TRIP_CHASE_SETTINGS, { enabled: true, action_reminders: true, auto_decide: false })
  const s = parseChaseSettings(NEW_TRIP_CHASE_SETTINGS)
  assert(summaryRemindersOn(s) && actionRemindersOn(s))
  assertFalse(s.auto_decide)
  const sql = readFileSync(new URL('../../rehearsal/20261222150000_reminders_cron_cutover.sql', import.meta.url), 'utf8')
  assert(sql.includes(`set default '{"enabled": true, "action_reminders": true, "auto_decide": false}'::jsonb`), 'the cut-over default must match NEW_TRIP_CHASE_SETTINGS')
})
