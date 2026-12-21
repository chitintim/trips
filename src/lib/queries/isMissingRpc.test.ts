import { describe, it, expect, vi } from 'vitest'

vi.mock('../supabase', () => ({ supabase: {} }))

import { isMissingRpc } from './useExpenses'

// Real error shapes from PostgREST and Postgres.
const cases: Array<{ name: string; error: { code?: string; message: string; hint?: string } | null; fn: string; expected: boolean }> = [
  { name: 'PostgREST: function not in schema cache', error: { code: 'PGRST202', message: 'Could not find the function public.save_expense(p_client_id, p_expected_updated_at, p_expense, p_splits) in the schema cache', hint: 'Perhaps you meant to call the function public.save_expenses(...)' }, fn: 'save_expense', expected: true },
  { name: 'PostgREST: a different function is missing', error: { code: 'PGRST202', message: 'Could not find the function public.other_thing(a) in the schema cache' }, fn: 'save_expense', expected: false },
  { name: 'PostgREST: a function whose name only starts the same', error: { code: 'PGRST202', message: 'Could not find the function public.save_expense_v2(a) in the schema cache' }, fn: 'save_expense', expected: false },
  { name: 'Postgres: function does not exist', error: { code: '42883', message: 'function public.save_expense(jsonb, jsonb, uuid, timestamp with time zone) does not exist' }, fn: 'save_expense', expected: true },
  { name: 'Postgres: another function used inside is missing', error: { code: '42883', message: 'function public.compute_x(uuid) does not exist' }, fn: 'save_expense', expected: false },
  { name: 'Postgres: operator does not exist', error: { code: '42883', message: 'operator does not exist: uuid = text' }, fn: 'save_expense', expected: false },
  { name: 'real refusal that happens to say "does not exist"', error: { code: 'P0001', message: 'That person does not exist on this trip', hint: 'not_on_trip' }, fn: 'save_expense', expected: false },
  { name: 'missing table', error: { code: '42P01', message: 'relation "public.expenses" does not exist' }, fn: 'save_expense', expected: false },
  { name: 'missing column', error: { code: '42703', message: 'column "foo" of relation "expenses" does not exist' }, fn: 'save_expense', expected: false },
  { name: 'message only, no code (not trusted)', error: { message: 'Could not find the function public.save_expense(a) in the schema cache' }, fn: 'save_expense', expected: false },
  { name: 'a bare 404', error: { code: '404', message: 'Not Found' }, fn: 'save_expense', expected: false },
  { name: 'no error', error: null, fn: 'save_expense', expected: false },
]

describe('isMissingRpc', () => {
  for (const c of cases) it(c.name, () => expect(isMissingRpc(c.error, c.fn)).toBe(c.expected))
})
