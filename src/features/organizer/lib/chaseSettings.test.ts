import { describe, it, expect } from 'vitest'
import { DEFAULT_SETTINGS, NEW_TRIP_CHASE_SETTINGS, actionRemindersOn, hourInQuietHours, parseChaseSettings, summaryRemindersOn } from './chaseSettings'

describe('chase settings (front-end mirror)', () => {
  it('an older trip: summary off, to-do ladder on, not paused', () => {
    const s = parseChaseSettings(null)
    expect(s).toEqual(DEFAULT_SETTINGS)
    expect(summaryRemindersOn(s)).toBe(false)
    expect(actionRemindersOn(s)).toBe(true)
  })
  it('the new-trip default turns reminders on and automatic decisions off', () => {
    const s = parseChaseSettings(NEW_TRIP_CHASE_SETTINGS)
    expect(s.enabled).toBe(true)
    expect(s.auto_decide).toBe(false)
    expect(summaryRemindersOn(s)).toBe(true)
  })
  it('paused switches off the summary and the to-do ladder', () => {
    const s = parseChaseSettings({ enabled: true, paused: true })
    expect(summaryRemindersOn(s)).toBe(false)
    expect(actionRemindersOn(s)).toBe(false)
  })
  it('quiet hours wrap midnight and are read on the hour you give', () => {
    const s = parseChaseSettings({ quiet_hours: { start: 22, end: 8 } })
    expect(hourInQuietHours(s, 23)).toBe(true)
    expect(hourInQuietHours(s, 7)).toBe(true)
    expect(hourInQuietHours(s, 8)).toBe(false)
    expect(hourInQuietHours(parseChaseSettings({ quiet_hours: { start: 5, end: 5 } }), 5)).toBe(false)
  })
})
