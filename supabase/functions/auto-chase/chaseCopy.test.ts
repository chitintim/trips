import { assertEquals, assertStringIncludes } from 'jsr:@std/assert@1'
import {
  answerDescription, checkinDescription, claimDescription, conditionalDateDescription, confirmPaymentDescription, dateText, momentText, noTransportDescription,
  payDescription, rsvpDescription, startsIn, travelDescription, waitlistOfferDescription,
} from './chaseCopy.ts'

const D = '2026-11-17T10:00:00Z'
const NOW = new Date('2026-11-10T09:00:00Z')

Deno.test('wording uses the approved vocabulary (question / answer / to-do / Are you coming?)', () => {
  assertEquals(answerDescription('Where to stay', false, D, 'Europe/London', NOW), 'Answer the question "Where to stay" before Tue 17 Nov, 10:00 (UK time)')
  assertEquals(answerDescription('Ski rental', true, D, 'Europe/London', NOW), 'Choose your own for "Ski rental" before Tue 17 Nov, 10:00 (UK time)')
  assertStringIncludes(rsvpDescription('Japow 2027', '2026-11-17'), 'Are you coming to Japow 2027?')
  assertStringIncludes(conditionalDateDescription('Japow 2027', '2026-11-16'), 'Are you coming to Japow 2027?')
  assertStringIncludes(waitlistOfferDescription('Japow 2027'), 'A spot opened up on Japow 2027')
  assertEquals(claimDescription('Dinner at Kumo', 86, 'GBP'), 'Say what you had on Dinner at Kumo (£86)')
  assertEquals(payDescription('Japow', 120, 'GBP'), 'Pay £120 to settle up for "Japow"')
  assertEquals(payDescription('Japow', 120, 'GBP', 'Tim'), 'Pay Tim £120 to settle up for "Japow"')
  assertEquals(confirmPaymentDescription('Japow', 42.5, 'GBP'), 'Confirm you received £42.50 for "Japow"')
  assertEquals(confirmPaymentDescription('Japow', 42.5, 'GBP', 'Sam'), 'Confirm Sam paid you £42.50 for "Japow"')
  assertStringIncludes(travelDescription('Japow', 9), 'Add your flights or travel times')
})

Deno.test('no retired words in any email line', () => {
  const all = [
    answerDescription('Q', false, D, 'Europe/London', NOW), answerDescription('Q', true, D, 'Europe/London', NOW), rsvpDescription('T', '2026-11-17'),
    conditionalDateDescription('T', '2026-11-16'), waitlistOfferDescription('T'), claimDescription('X', 1, 'GBP'), payDescription('T', 1, 'GBP'),
    confirmPaymentDescription('T', 1, 'GBP'), travelDescription('T', 5), noTransportDescription('T', 5), checkinDescription('Flight', 'ABC123'),
  ].join('\n')
  for (const word of [/\bvote\b/i, /\bpoll\b/i, /\baction\b/i, /\bblocker/i, /unvoted/i]) assertEquals(word.test(all), false, String(word))
})

Deno.test('a moment is written on the recipient\'s clock with the zone named; a vote closing Sat 02:00 in Hong Kong is not "Fri"', () => {
  const closes = '2026-12-11T18:00:00Z' // Sat 12 Dec 02:00 in Hong Kong
  assertEquals(momentText(closes, 'Asia/Hong_Kong', NOW), 'Sat 12 Dec, 02:00 (HK time)')
  assertEquals(momentText(closes, 'Europe/London', NOW), 'Fri 11 Dec, 18:00 (UK time)')
  assertEquals(momentText(closes, 'UTC', NOW), 'Fri 11 Dec, 18:00 (UTC)')
  assertEquals(momentText(closes, 'America/Los_Angeles', NOW), 'Fri 11 Dec, 10:00 (Los Angeles time)')
})

Deno.test('a calendar date is just the date', () => {
  assertEquals(dateText('2026-12-12'), 'Sat 12 Dec')
  assertEquals(dateText('2026-12-12T00:00:00Z'), 'Sat 12 Dec')
  assertStringIncludes(rsvpDescription('Japow', '2026-12-12'), 'Please reply by Sat 12 Dec.')
})

Deno.test('countdown wording comes from the real number, with plurals', () => {
  assertEquals(startsIn(1), 'starts tomorrow')
  assertEquals(startsIn(2), 'starts in 2 days')
  assertEquals(startsIn(30), 'starts in 30 days')
  assertEquals(noTransportDescription('Japow', 1), '"Japow" starts tomorrow and nobody has booked flights or transport yet. Worth chasing?')
  assertEquals(travelDescription('Japow', 9), 'Add your flights or travel times: "Japow" starts in 9 days.')
  assertEquals(/1 days|2 weeks/.test([travelDescription('J', 1), noTransportDescription('J', 1), travelDescription('J', 3)].join(' ')), false)
  assertStringIncludes(checkinDescription('BA 117', 'XYZ789'), 'The trip starts tomorrow.')
})
