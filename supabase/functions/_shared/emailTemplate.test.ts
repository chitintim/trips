/**
 * Unit tests for the digest empty-content guards (2026-07-19 incident: a
 * test digest for a trip with zero open actions rendered and SENT a
 * "0 things need your attention" email). Run with:
 *   deno test supabase/functions/_shared/emailTemplate.test.ts
 */
import { assert, assertEquals } from 'jsr:@std/assert@1'
import { type DigestTripSection, renderDigestEmail } from './emailTemplate.ts'

const APP_URL = 'https://trips.fontem.ai'

function section(overrides: Partial<DigestTripSection>): DigestTripSection {
  return { tripName: 'Trip', tripLink: `${APP_URL}/t`, actionRows: [], otherLines: [], ...overrides }
}

const sampleRow = {
  title: 'Book the ferry',
  deadlineLabel: 'Fri 1 Aug',
  chipLabel: 'Due in 6 days',
  chipTone: 'upcoming' as const,
}

Deno.test('renderDigestEmail: a section with zero items is not rendered', () => {
  const rendered = renderDigestEmail({
    greetingName: 'Tim',
    sections: [
      section({ tripName: 'Sailing Sicily', actionRows: [sampleRow] }),
      section({ tripName: 'Japan 2026' }), // empty -- must vanish
    ],
    ...LEAD,
  })
  assert(rendered.html.includes('Sailing Sicily'))
  assert(!rendered.html.includes('Japan 2026'))
  assert(!rendered.text.includes('Japan 2026'))
  // Footer must not claim the email is about the dropped trip either.
  assert(!rendered.html.includes('Japan'))
  assertEquals(rendered.itemCount, 1)
})

const LEAD = { subject: 'Japow 2027: reply by Friday', cta: { label: 'Open the trip', url: 'https://trips.fontem.ai/t' } }

Deno.test('renderDigestEmail: all-empty input reports itemCount 0 (caller must not send)', () => {
  const rendered = renderDigestEmail({
    greetingName: 'Tim',
    sections: [section({ tripName: 'Japan 2026' }), section({ tripName: 'test4' })],
    ...LEAD,
  })
  assertEquals(rendered.itemCount, 0)
  assert(!rendered.html.includes('Japan 2026'))
  assert(!rendered.html.includes('test4'))
})

Deno.test('renderDigestEmail: itemCount counts actions plus other lines after filtering', () => {
  const rendered = renderDigestEmail({
    greetingName: 'Tim',
    sections: [
      section({
        tripName: 'Sailing Sicily',
        actionRows: [sampleRow, { ...sampleRow, title: 'Check in online' }],
        otherLines: [{ description: 'Vote on dinner', link: `${APP_URL}/t` }],
      }),
      section({ tripName: 'Empty trip' }),
    ],
    ...LEAD,
  })
  assertEquals(rendered.itemCount, 3)
  assertEquals(rendered.subject, LEAD.subject)
})

Deno.test('renderDigestEmail: the subject and the one button are the ones given (emailTemplateSubject.ts chooses them)', () => {
  const rendered = renderDigestEmail({ greetingName: 'Tim', sections: [section({ actionRows: [sampleRow] })], ...LEAD })
  assertEquals(rendered.subject, 'Japow 2027: reply by Friday')
  assert(rendered.html.includes('>Open the trip</a>'))
  assert(rendered.text.includes('Open the trip: https://trips.fontem.ai/t'))
  assertEquals(rendered.html.match(/background:#0f766e;color:#ffffff/g)?.length, 1, 'one main button')
})

Deno.test('renderDigestEmail: messages to the group come first in their trip, escaped, and are news, not to-dos', () => {
  const updates = [{ text: 'From Olivia: Team dinner is now <20:00>', link: `${APP_URL}/t` }]
  const only = renderDigestEmail({ greetingName: 'Tim', sections: [section({ tripName: 'Japow 2027', updates })], ...LEAD })
  assertEquals(only.itemCount, 1)
  assert(only.html.includes('News from your trips:') && only.html.includes('Team dinner is now &lt;20:00&gt;'))
  assert(only.text.includes("You're receiving this because you're on the trip Japow 2027."))
  assert(!only.html.includes('reminders are on'))
  const mixed = renderDigestEmail({ greetingName: 'Tim', sections: [section({ tripName: 'Japow 2027', updates, actionRows: [sampleRow] })], ...LEAD })
  assert(mixed.html.indexOf('Team dinner') < mixed.html.indexOf('Book the ferry'))
  assert(mixed.text.indexOf('Team dinner') < mixed.text.indexOf('Book the ferry'))
  assert(mixed.html.includes('reminders are on for it'))
})

Deno.test('renderDigestEmail: action rows and footer carry their exact deep links (html and text)', () => {
  const rendered = renderDigestEmail({
    greetingName: 'Tim',
    sections: [
      section({
        tripName: 'Sailing Sicily',
        actionRows: [{ ...sampleRow, link: `${APP_URL}/t?open=todo:a1` }],
        otherLines: [{ description: 'Answer "Where to stay"', link: `${APP_URL}/t?open=question:s1` }],
        todosLink: `${APP_URL}/t?open=todos`,
      }),
    ],
    ...LEAD,
  })
  assert(rendered.html.includes('href="https://trips.fontem.ai/t?open=todo:a1"'))
  assert(rendered.html.includes('href="https://trips.fontem.ai/t?open=question:s1"'))
  assert(rendered.html.includes('href="https://trips.fontem.ai/t?open=todos"'))
  assert(rendered.html.includes('See all your to-dos'))
  assert(rendered.text.includes('https://trips.fontem.ai/t?open=todo:a1'))
  assert(rendered.text.includes('See all your to-dos: https://trips.fontem.ai/t?open=todos'))
  assert(!rendered.subject.includes('attention'))
  assert(!rendered.html.includes('things on your trips'))
})

Deno.test('renderDigestEmail: rows without links and sections without todosLink render as before', () => {
  const rendered = renderDigestEmail({ greetingName: 'Tim', sections: [section({ actionRows: [sampleRow] })], ...LEAD })
  assert(!rendered.html.includes('See all your to-dos'))
  assert(rendered.html.includes('Book the ferry'))
})

Deno.test('renderDigestEmail: decisions-only email is "we have an answer", not a to-do email', () => {
  const rendered = renderDigestEmail({
    greetingName: 'Tim',
    sections: [
      section({
        tripName: 'Japow 2027',
        decisions: [{ headline: '"Where to stay" \u2014 it\'s Hotel Kumo', details: ['\u00a3120 per person', 'Sam is booking it'], link: `${APP_URL}/t?open=question:s1` }],
        todosLink: `${APP_URL}/t?open=todos`,
      }),
    ],
    ...LEAD,
  })
  assertEquals(rendered.itemCount, 1)
  assert(rendered.html.includes('We have an answer'))
  assert(rendered.html.includes('Sam is booking it'))
  assert(rendered.html.includes(`${APP_URL}/t?open=question:s1`))
  assert(rendered.text.includes(`${APP_URL}/t?open=question:s1`))
  assert(!rendered.html.includes('to-dos are waiting')) // no to-do wording or footer
  assert(!rendered.html.includes('See all your to-dos'))
})

Deno.test('renderDigestEmail: decisions fold into a to-do digest and count as items', () => {
  const base = section({ tripName: 'Japow 2027', actionRows: [sampleRow] })
  const without = renderDigestEmail({ greetingName: 'Tim', sections: [base], ...LEAD })
  const withDecision = renderDigestEmail({
    greetingName: 'Tim',
    sections: [{ ...base, decisions: [{ headline: '"Dinner" \u2014 it\'s Ramen', details: [], link: `${APP_URL}/t?open=question:s2` }] }],
    ...LEAD,
  })
  assertEquals(withDecision.subject, without.subject)
  assertEquals(withDecision.itemCount, 2)
  assert(withDecision.html.includes('A few to-dos are waiting on you'))
  assert(withDecision.html.includes("it&#39;s Ramen") || withDecision.html.includes("it's Ramen"))
})

Deno.test('renderDigestEmail: no decisions -> output identical to before (to-do digests unchanged)', () => {
  const r = renderDigestEmail({ greetingName: 'Tim', sections: [section({ tripName: 'T', actionRows: [sampleRow] })], ...LEAD })
  assert(!r.html.includes('We have an answer'))
  assert(r.html.includes('A few to-dos are waiting on you'))
})

import { renderSecondaryButton } from './emailTemplate.ts'
Deno.test('renderSecondaryButton: outlined link, label and url escaped', () => {
  const h = renderSecondaryButton('No <b>', 'https://x.y/?a=1&b="2"')
  assert(h.includes('border:1px solid'))
  assert(h.includes('No &lt;b&gt;'))
  assert(h.includes('href="https://x.y/?a=1&amp;b=&quot;2&quot;"'))
  assert(!h.includes('<b>'))
})

import { assert as assertW4, assertEquals as eqW4 } from 'jsr:@std/assert@1'
import { renderWaitlistOfferEmail as offerEmail, renderDigestEmail as digestEmail } from './emailTemplate.ts'

const oneSection = (tripName: string, extra: Record<string, unknown> = {}) => ({
  tripName,
  tripLink: 'https://t.example/trip',
  actionRows: [],
  otherLines: [{ description: 'Answer "Where?" <b>now</b>', link: 'https://t.example/q?a=1&b=2' }],
  ...extra,
})

Deno.test('digest: full document, escaped text, subject on one line', () => {
  const r = digestEmail({ greetingName: 'A<script>', sections: [oneSection('Japan\r\nBcc: x@y.z "&"')], ...LEAD })
  assert(r.html.startsWith('<!doctype html>'))
  assert(r.html.includes('color-scheme'))
  assert(!r.html.includes('<script>'))
  assert(r.html.includes('A&lt;script&gt;'))
  assert(r.html.includes('&lt;b&gt;now&lt;/b&gt;'))
  assert(r.html.includes('a=1&amp;b=2'))
  assert(!/[\r\n]/.test(r.subject))
})

Deno.test('digest: footer says why, and offers stop-all and profile links in html and text', () => {
  const r = digestEmail({
    greetingName: 'Sam', sections: [oneSection('Japan', { muteUrl: 'https://u.example/mute?t=1' })], ...LEAD,
    footer: { unsubscribeUrl: 'https://u.example/all?t=2', profileUrl: 'https://t.example/profile' }, zoneNote: 'Times are shown in UK time.',
  })
  for (const part of [r.html, r.text]) {
    assert(part.includes("You're receiving this because you're on the trip Japan and reminders are on for it."))
    assert(part.includes('https://u.example/all?t=2'))
    assert(part.includes('https://u.example/mute?t=1'))
    assert(part.includes('https://t.example/profile'))
    assert(part.includes('Times are shown in UK time.'))
  }
})

Deno.test('digest: without footer links the profile-settings line stays', () => {
  const r = digestEmail({ greetingName: 'Sam', sections: [oneSection('Japan')], ...LEAD })
  assert(r.html.includes('You can turn these emails off in your profile settings.'))
  assert(r.text.includes('You can turn these emails off in your profile settings.'))
  const two = digestEmail({ greetingName: 'Sam', sections: [oneSection('Japan', { otherLines: [{ description: 'a', link: 'https://x.example/a' }, { description: 'b', link: 'https://x.example/b' }] })], ...LEAD })
  assert(two.html.includes('>b <a') || two.text.includes('• b'))
})

Deno.test('waitlist offer: subject, expiry, button, escaping, footer', () => {
  const r = offerEmail({
    greetingName: 'Ana', tripName: 'Ski "<i>"\nweek', expiresLabel: 'Fri 12 Dec, 17:00 (HK time)', openUrl: 'https://t.example/trip?open=rsvp&x=1',
    footer: { unsubscribeUrl: 'https://u.example/all?t=2' },
  })
  eqW4(r.subject, 'A place has opened up on Ski "<i>" week')
  assertW4(r.html.includes('Fri 12 Dec, 17:00 (HK time)') && r.text.includes('Fri 12 Dec, 17:00 (HK time)'))
  assertW4(r.html.includes('open=rsvp&amp;x=1'))
  assertW4(!r.html.includes('<i>'))
  assertW4(r.text.includes('https://u.example/all?t=2'))
  assertW4(r.text.includes('on the waitlist'))
})
