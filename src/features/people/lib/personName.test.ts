import { describe, it, expect } from 'vitest'
import { personName, firstNameOf, personNames, cleanNameInput } from './personName'

describe('personName', () => {
  it('prefers the full name, trimmed', () => {
    expect(personName({ full_name: '  Ada   Lovelace ' })).toBe('Ada Lovelace')
  })
  it('treats a name of only spaces as no name', () => {
    expect(personName({ full_name: '   ', first_name: ' ', last_name: '', email: 'ada@example.invalid' })).toBe('ada@example.invalid')
    expect(personName({ full_name: '  ' })).toBe('Someone')
    expect(personName(null)).toBe('Someone')
  })
  it('falls back to first and last name', () => {
    expect(personName({ first_name: 'Ada ', last_name: ' L' })).toBe('Ada L')
  })
  it('lets the caller choose the fallback word', () => {
    expect(personName(undefined, { fallback: 'This person' })).toBe('This person')
  })
})

describe('firstNameOf', () => {
  it('uses first_name even when it has two words', () => {
    expect(firstNameOf({ first_name: 'Mary Ann', full_name: 'Mary Ann Smith' })).toBe('Mary Ann')
  })
  it('takes the first word of the full name, then the start of the email', () => {
    expect(firstNameOf({ full_name: 'Ada Lovelace' })).toBe('Ada')
    expect(firstNameOf({ email: 'ada.l@example.invalid' })).toBe('ada.l')
    expect(firstNameOf({ first_name: '  ', full_name: ' ' })).toBe('')
  })
})

describe('personNames', () => {
  it('tells apart people who share a first name', () => {
    const m = personNames([
      { id: '1', first_name: 'Alex', last_name: 'Tan' },
      { id: '2', first_name: 'Alex', last_name: 'Wong' },
      { id: '3', first_name: 'Sam', last_name: 'Lee' },
    ])
    expect(m.get('1')).toBe('Alex T')
    expect(m.get('2')).toBe('Alex W')
    expect(m.get('3')).toBe('Sam')
  })
})

describe('cleanNameInput', () => {
  it('trims and collapses spaces; whitespace only becomes empty', () => {
    expect(cleanNameInput('  Ada   B ')).toBe('Ada B')
    expect(cleanNameInput('   ')).toBe('')
    expect(cleanNameInput(null)).toBe('')
  })
})
