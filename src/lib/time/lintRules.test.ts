// The date lint selectors must flag the banned patterns and leave the allowed ones alone.
import { describe, expect, it } from 'vitest'
import { Linter } from 'eslint'
import { DATE_LINT_RULES } from './lintRules.mjs'

const linter = new Linter()
const config = [{ files: ['**/*.js'], rules: { 'no-restricted-syntax': ['warn', ...DATE_LINT_RULES] as unknown as [string] } }]
const flagged = (code: string) => linter.verify(code, config as never, 'x.js').filter((m) => m.ruleId === 'no-restricted-syntax').length

describe('date lint', () => {
  it.each([
    "const d = new Date().toISOString().slice(0, 10)",
    "const d = new Date(x).toISOString().slice(0,10)",
    "const d = trip.created_at ? new Date(trip.created_at).toISOString().split('T')[0] : ''",
    "const d = new Date().toISOString().substring(0, 10)",
    "const s = new Date(trip.start_date)",
    "const s = new Date(row.event_date).toLocaleDateString('en-GB')",
    "const s = new Date(item.date)",
    "const s = new Date(t.due_date)",
    "const s = new Date('2026-12-21')",
  ])('flags %s', (code) => expect(flagged(code)).toBeGreaterThan(0))

  it.each([
    "const d = todayLocal()",
    "const d = new Date()",
    "const d = new Date(y, m - 1, day)",
    "const d = new Date(Date.UTC(2026, 11, 21))",
    "const d = new Date(trip.start_date + 'T00:00:00')",
    "const d = new Date(`${date}T12:00:00`)",
    "const iso = new Date().toISOString()",
    "const s = x.slice(0, 10)",
    "const t = new Date(item.created_at)",
    "const t = new Date('2026-12-21T09:00:00Z')",
  ])('allows %s', (code) => expect(flagged(code)).toBe(0))
})
