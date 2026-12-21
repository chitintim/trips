import { assert, assertEquals } from 'jsr:@std/assert@1'
import { appBaseUrl, DEFAULT_APP_BASE_URL, nudgeDeepLink, openParamForBlocker, sanitizeNudgeMessage } from './appUrl.ts'

const TRIP = '10000000-0000-4000-8000-000000000001'
const ID = 'AAAAAAAA-0000-4000-8000-000000000001'

Deno.test('base address: the app host by default, junk and non-web schemes fall back, trailing slashes go', () => {
  assertEquals(DEFAULT_APP_BASE_URL, 'https://trips.fontem.ai')
  assertEquals(appBaseUrl(undefined), 'https://trips.fontem.ai')
  assertEquals(appBaseUrl(''), 'https://trips.fontem.ai')
  assertEquals(appBaseUrl('   '), 'https://trips.fontem.ai')
  assertEquals(appBaseUrl('javascript:alert(1)'), 'https://trips.fontem.ai')
  assertEquals(appBaseUrl('not a url'), 'https://trips.fontem.ai')
  assertEquals(appBaseUrl('https://staging.fontem.ai/'), 'https://staging.fontem.ai')
  assertEquals(appBaseUrl('https://example.com/app///'), 'https://example.com/app')
})

Deno.test('deep links use ?open= with the target the app routes, per blocker type', () => {
  const b = 'https://trips.fontem.ai'
  assertEquals(nudgeDeepLink(b, TRIP, 'pending_rsvp'), `${b}/${TRIP}?open=rsvp`)
  assertEquals(nudgeDeepLink(b, TRIP, 'unvoted_poll', ID), `${b}/${TRIP}?open=question:${ID.toLowerCase()}`)
  assertEquals(nudgeDeepLink(b, TRIP, 'unclaimed_items', ID), `${b}/${TRIP}?open=claim:${ID.toLowerCase()}`)
  assertEquals(nudgeDeepLink(b, TRIP, 'unpaid_settlement', ID), `${b}/${TRIP}?open=payment:${ID.toLowerCase()}`)
  assertEquals(nudgeDeepLink(b, TRIP, 'unpaid_settlement'), `${b}/${TRIP}?open=settle`)
  assertEquals(nudgeDeepLink(b, TRIP, 'unbooked_won_poll', ID), `${b}/${TRIP}?open=book:${ID.toLowerCase()}`)
  assertEquals(nudgeDeepLink(b, TRIP, 'expiring_cancellation_window', ID), `${b}/${TRIP}?open=todos`)
  assertEquals(openParamForBlocker('unvoted_poll', 'not-a-uuid'), 'todos') // a non-id never becomes part of a link
  assertEquals(nudgeDeepLink(`${b}/`, TRIP, 'pending_rsvp'), `${b}/${TRIP}?open=rsvp`)
})

Deno.test('message: every address except our link is removed, and our link is added when missing', () => {
  const link = `https://trips.fontem.ai/${TRIP}?open=rsvp`
  assertEquals(sanitizeNudgeMessage(`Hey Alex! Quick one, can you say if you are coming? ${link}`, link), `Hey Alex! Quick one, can you say if you are coming? ${link}`)
  assertEquals(sanitizeNudgeMessage('Hey! Please sign in again at https://evil.example/login to continue', link), `Hey! Please sign in again at to continue ${link}`)
  assertEquals(sanitizeNudgeMessage(`Reply here www.evil.example/x or here: ${link}`, link), `Reply here or here: ${link}`)
  assertEquals(sanitizeNudgeMessage(`Go to evil.com/pay then ${link} thanks`, link), `Go to then ${link} thanks`)
  assertEquals(sanitizeNudgeMessage('Hey, no link yet', link), `Hey, no link yet ${link}`)
  assertEquals(sanitizeNudgeMessage('', link), link)
  const doubled = sanitizeNudgeMessage(`${link} and also https://phish.example/a and again ${link}`, link)
  assert(!doubled.includes('phish.example') && doubled.split(link).length === 3)
  // a look-alike that merely starts with our link is NOT our link
  assert(!sanitizeNudgeMessage(`see https://trips.fontem.ai.evil.example/x ${link}`, link).includes('evil.example'))
})
