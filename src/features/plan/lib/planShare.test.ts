import { describe, expect, it } from 'vitest'
import { changeMessage, dayMessage, isJustOnePerson, isMoved, LATEST, LEFT_OUT, planMessage, shareLine, withoutSecrets } from './planShare'

const at = (date: string, startTime: string | null, endTime: string | null = null, allDay = false) => ({ date, startTime, endTime, allDay })
const say = (before: ReturnType<typeof at>, after: ReturnType<typeof at> | null) => changeMessage({ tripName: 'Japow 2027', title: 'Team dinner', before, after, link: 'L' })

describe('plan as words', () => {
  it('writes one line per thing, with its place and address', () => {
    expect(shareLine({ date: '2027-01-25', time: '09:00:00', title: 'Avalanche course', placeName: 'Hakuba 47', address: '1 Snow Street' })).toBe('09:00 Avalanche course, Hakuba 47, 1 Snow Street')
    expect(shareLine({ date: null, time: null, title: 'Dinner at Hakuba 47', placeName: 'Hakuba 47' })).toBe('Dinner at Hakuba 47')
  })
  it('never carries a reference or a code, even typed into a title or an address', () => {
    const secrets = ['REF-1003', '4471#', 'a1']
    const lines = [{ date: '2027-01-26', time: '10:00', title: 'Hire shop (REF-1003)' }, { date: '2027-01-25', time: null, title: 'Door 4471#', address: 'Flat 2, ref ref-1003' }]
    for (const text of [dayMessage('T', lines.slice(0, 1), 'L', secrets), planMessage('T', lines, 'L', secrets)]) {
      expect(text).not.toMatch(/REF-1003|4471/i)
      expect(text.endsWith(`${LEFT_OUT}\nL`)).toBe(true)
    }
    expect(planMessage('T', lines, 'L', secrets)).toContain('Mon 25 Jan\nDoor')
    expect(withoutSecrets('Table a1 for 12', secrets)).toBe('Table a1 for 12')
  })
  it('says where the latest is, with the link alone on the last line, when nothing was taken out', () => {
    expect(dayMessage('T', [{ date: '2027-01-25', time: null, title: 'Ski' }], 'L', ['REF-1003'])).toBe(`T, Mon 25 Jan\nSki\n\n${LATEST}\nL`)
    expect(LEFT_OUT).toBe("Booking numbers and codes aren't in this message. They're in the app:")
  })
  it('knows an entry that is one person’s own, and that a journey is not', () => {
    expect(isJustOnePerson({ participant_ids: ['a'], metadata: null })).toBe(true)
    expect(isJustOnePerson({ participant_ids: ['a'], metadata: { travel_details: true } })).toBe(false)
    expect(isJustOnePerson({ participant_ids: null, metadata: null })).toBe(false)
  })
})

describe('the change to tell', () => {
  it('says the new day or time and what it was', () => {
    expect(say(at('2027-01-25', '19:00:00'), at('2027-01-25', '20:00'))).toBe('Team dinner on Japow 2027 is now Mon 25 Jan, 20:00 (it was 19:00).\nL')
    expect(say(at('2027-01-25', '19:00'), at('2027-01-26', '19:00'))).toBe('Team dinner on Japow 2027 is now Tue 26 Jan, 19:00 (it was Mon 25 Jan, 19:00).\nL')
    expect(say(at('2027-01-25', '19:00', '21:00'), at('2027-01-25', '19:00', '22:00'))).toContain('19:00 to 22:00 (it was 19:00 to 21:00)')
    expect(say(at('2027-01-25', '19:00'), at('2027-01-25', null, null, true))).toContain('Mon 25 Jan, all day (it was 19:00)')
    expect(say(at('2027-01-25', '19:00'), null)).toBe('Team dinner on Japow 2027, Mon 25 Jan at 19:00, is off.\nL')
  })
  it('is not for seconds, a title or a note', () => {
    expect(isMoved(at('2027-01-25', '19:00:00'), at('2027-01-25', '19:00'))).toBe(false)
  })
})
