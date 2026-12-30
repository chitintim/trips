import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { describeNotificationKind, renderActivity } from './activity'

describe('describeNotificationKind', () => {
  it('returns known labels/icons for auto-chase kinds', () => {
    expect(describeNotificationKind('overdue_action')).toEqual({ icon: 'warning', label: 'To-do past its date' })
    expect(describeNotificationKind('action_due_7d').label).toBe('To-do due in 7 days')
    expect(describeNotificationKind('action_due_1d').label).toBe('To-do due tomorrow')
  })

  it('renders approved wording for the question and reset verbs', () => {
    const e = (verb: string, label: string) => ({ verb, entity: { label }, actor: null }) as never
    expect(renderActivity(e('vote_cast', 'Where to stay'), 'Sam').text).toBe('Sam answered "Where to stay"')
    expect(renderActivity(e('decision_reopened', 'Where to stay'), 'Sam').text).toBe('Sam reopened the question "Where to stay"')
    expect(renderActivity(e('question_deleted', 'Where to stay'), 'Sam').text).toBe('Sam deleted the question "Where to stay"')
    expect(renderActivity(e('confirmations_reset', '3'), 'Sam').text).toBe('Sam reset replies to Are you coming? (3 cleared)')
  })

  it('words a changed receipt-table share and never shows raw verbs for unknown types', () => {
    const row = { verb: 'receipt_table_share_changed', entity: { type: 'expense', id: 'x', label: 'Pizza night' }, actor: null, metadata: { line: 'Bread', user_id: 'u1', from: 1, to: 2, currency: 'GBP' } } as never
    expect(renderActivity(row, 'Someone', () => 'Tim').text).toBe("Tim's share of Bread on Pizza night went up from £1.00 to £2.00 because someone wasn't there")
    expect(renderActivity({ verb: 'receipt_table_share_changed', entity: null, actor: null, metadata: null } as never, 'Someone').text).toBe('A share of an item changed')
    expect(renderActivity({ verb: 'brand_new_thing', entity: null, actor: null } as never, 'Sam').text).toBe('Something changed on the trip')
  })

  it('calls an unknown kind "Reminder": it is listed, never by its stored key', () => {
    expect(describeNotificationKind('some_future_kind')).toEqual({ icon: 'mail', label: 'Reminder' })
  })

  it('says who was added when someone else adds a person to the trip', () => {
    const e = (actor: string, id: string) => ({ verb: 'participant_joined', entity: { type: 'participant', id, label: 'participant' }, actor }) as never
    const names: Record<string, string> = { u2: 'Salim' }
    expect(renderActivity(e('u1', 'u2'), 'Tim', (id) => names[id]).text).toBe('Tim added Salim to the trip')
    expect(renderActivity(e('u1', 'u2'), 'Tim').text).toBe('Tim added someone to the trip')
    // joining yourself keeps the old wording
    expect(renderActivity(e('u1', 'u1'), 'Tim', (id) => names[id]).text).toBe('Tim joined the trip as participant')
  })

  it('has wording for re-ask and retract', () => {
    const e = (verb: string) => ({ verb, entity: { label: 'A → B' }, actor: null }) as never
    expect(renderActivity(e('settlement_re_asked'), 'Sam').text).toContain('checked again')
    expect(renderActivity(e('settlement_retracted'), 'Sam').text).toContain('took back a sent payment')
  })

  it('says that a removed payment had been confirmed, and never the amount', () => {
    const e = (metadata: unknown) => ({ verb: 'settlement_retracted', entity: { type: 'settlement', id: 's', label: 'Ana → Ben' }, actor: 'u', metadata }) as never
    expect(renderActivity(e({ was_status: 'confirmed', amount: 12.5, currency: 'GBP' }), 'Sam').text).toBe('Sam removed a payment that had been confirmed (Ana → Ben)')
    expect(renderActivity(e({ was_status: 'marked_paid', amount: 12.5, currency: 'GBP' }), 'Sam').text).toBe('Sam took back a sent payment (Ana → Ben)')
  })
})

describe('a reply an organiser wrote for somebody (set_reply_for)', () => {
  const row = (label: string) => ({ verb: 'rsvp_changed', entity: { type: 'confirmation', id: 'u2', label }, metadata: { for: 'u2' }, actor: 'u1' }) as never
  const names: Record<string, string> = { u2: 'Salim' }
  const text = (label: string) => renderActivity(row(label), 'Tim', (id) => names[id]).text

  it('says who was put down, and as what', () => {
    expect(text('confirmed')).toBe('Tim put Salim down as going')
    expect(text('interested')).toBe('Tim put Salim down as not sure')
    expect(text('declined')).toBe('Tim put Salim down as not going')
    expect(text('waitlist')).toBe('Tim put Salim down for the waitlist')
    expect(renderActivity(row('confirmed'), 'Tim').text).toBe('Tim put someone down as going')
  })

  it('a person’s own reply keeps its words', () => {
    expect(renderActivity({ verb: 'rsvp_changed', entity: { label: 'confirmed' }, actor: 'u1' } as never, 'Tim').text).toBe('Tim updated their reply to Are you coming?: confirmed')
  })

  it('names the message an organiser sent the group in the email list', () => {
    expect(describeNotificationKind('group_update').label).toBe('Message from an organiser')
  })
})

describe('questions and expenses', () => {
  const row = (verb: string, entity: object | null, metadata: object | null = null, actor: string | null = 'u1') => ({ verb, entity, metadata, actor }) as never
  const text = (entry: never) => renderActivity(entry, 'Sam', () => 'Alex').text

  it('says a new question was asked, and keeps an idea as an option', () => {
    expect(text(row('option_added', { type: 'section', label: 'Where to eat?' }, { question: true }))).toBe('Sam asked the question "Where to eat?"')
    expect(text(row('option_added', { type: 'section', label: 'Where to eat?' }, { via: 'assistant' }))).toBe('Sam asked the question "Where to eat?"')
    expect(text(row('option_added', { type: 'section', label: 'Noodle bar' }))).toBe('Sam added the option "Noodle bar"')
    expect(text(row('option_added', { type: 'option', label: 'Noodle bar' }, { via: 'assistant' }))).toBe('Sam added the option "Noodle bar"')
  })

  it('has a line for an expense edited, deleted and put back, with its name and nothing else', () => {
    const lunch = { type: 'expense', id: 'e1', label: 'Lunch' }
    expect(text(row('expense_edited', lunch))).toBe('Sam edited the expense "Lunch"')
    expect(text(row('expense_deleted', lunch))).toBe('Sam deleted the expense "Lunch"')
    expect(text(row('expense_added', lunch, { restored: true }))).toBe('Sam put back the expense "Lunch"')
    expect(text(row('expense_added', lunch))).toBe('Sam added the expense "Lunch"')
  })

  it('words every kind of line the database writes', () => {
    const verbs = ['expense_reitemised', 'receipt_sent_to_table', 'receipt_claims_set', 'receipt_claims_done', 'receipt_claims_not_there', 'receipt_claims_undone', 'receipt_deadline_set',
      'receipt_deadline_extended', 'receipt_deadline_shortened', 'receipt_deadline_applied', 'receipt_leftovers_shared', 'receipt_reopened', 'froze_settlement', 'unfroze_settlement',
      'waitlist_offered', 'role_changed', 'participant_left', 'trip_archived', 'trip_unarchived']
    for (const verb of verbs) expect(text(row(verb, null)), verb).not.toBe('Something changed on the trip')
    expect(text(row('waitlist_offered', { type: 'participant', id: 'u2', label: 'waitlist place' }))).toBe('Sam offered Alex a place')
    expect(text(row('role_changed', { type: 'participant', id: 'u2', label: 'organizer' }))).toBe('Sam made Alex an organiser')
    expect(text(row('role_changed', { type: 'participant', id: 'u2', label: 'participant' }))).toBe('Sam removed Alex as an organiser')
    expect(text(row('receipt_deadline_applied', { type: 'expense', label: 'Lunch' }, null, null))).toBe('Item picking closed on "Lunch"')
  })
})

describe('the assistant words the same kinds as the feed', () => {
  // get_changes lives with the edge functions, so its list is read as text.
  const keysIn = (file: string, start: string) => {
    const text = readFileSync(file, 'utf8')
    const from = text.indexOf(start)
    return [...text.slice(from, text.indexOf('\n}\n', from)).matchAll(/^ {2}(\w+):/gm)].map((m) => m[1]).sort()
  }
  it('has words for every kind the feed has words for', () => {
    const feed = keysIn('src/features/organizer/lib/activity.ts', 'const VERB_TEMPLATES')
    const assistant = keysIn('supabase/functions/trip-chat/tools/read/changes.ts', 'const PHRASES')
    expect(feed.length).toBeGreaterThan(40)
    expect(feed.filter((v) => !assistant.includes(v))).toEqual([])
  })
})
