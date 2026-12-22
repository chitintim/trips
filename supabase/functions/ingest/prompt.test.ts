// booking_date drives the plan entry and the stay shown on the plan, so the model must not return the day the booking was made.
import { assertStringIncludes } from 'jsr:@std/assert@1'
import { SYSTEM_PROMPT_STATIC } from './prompt.ts'

Deno.test('the prompt says booking_date is the day of the stay or travel, not the day it was booked', () => {
  assertStringIncludes(SYSTEM_PROMPT_STATIC, 'booking_date (bookings) is the day of the stay or travel')
  assertStringIncludes(SYSTEM_PROMPT_STATIC, 'NOT the day the booking was made')
})
