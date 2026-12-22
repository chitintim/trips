import { describe, expect, it } from 'vitest'
import { readableTitle } from './readableTitle'

describe('readableTitle', () => {
  it('leaves an ordinary title alone, also one that mentions an address', () => {
    expect(readableTitle('Snow monkeys')).toEqual({ text: 'Snow monkeys', href: null, host: null })
    expect(readableTitle('See https://example.test/a')).toMatchObject({ href: null })
  })
  it('turns a pasted address into words and a link', () => {
    expect(readableTitle('https://example.test/night-skiing-goryu')).toEqual({ text: 'Night skiing goryu', href: 'https://example.test/night-skiing-goryu', host: 'example.test' })
  })
  it('names the site when the address holds no words', () => {
    expect(readableTitle('https://example.test/p/83749283').text).toBe('Link to example.test')
    expect(readableTitle('www.example.test').text).toBe('Link to example.test')
  })
})
