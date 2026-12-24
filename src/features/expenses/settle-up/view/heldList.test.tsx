// @vitest-environment happy-dom
/**
 * A listed payment whose payer is held (owes only because of money not yet confirmed): the freeze preview does not tell them to pay, and everybody
 * else reads why the line waits, in the preview and after the freeze. The list that is frozen is the same.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { FreezeStep } from './FreezeStep'
import { WaitingListed } from './WaitingListed'

afterEach(cleanup)
const names: Record<string, string> = { anna: 'Anna', ben: 'Ben', cal: 'Cal' }
const list = [{ from: 'anna', to: 'ben', amount: 50, fromName: 'Anna', toName: 'Ben' }]
const settlements = [{ id: 'w', from_user_id: 'cal', to_user_id: 'anna', amount: 150, currency: 'GBP', status: 'marked_paid' }] as never
const held = new Set(['anna'])
// the two ways of paying differ here, so that each says its own result
const listFor = (fewest: boolean) => (fewest ? list : [...list, { from: 'dee', to: 'eli', amount: 1, fromName: '', toName: '' }])
const preview = (viewerId: string) => {
  render(<FreezeStep onClose={vi.fn()} listFor={listFor} currency="GBP" viewerId={viewerId} nameOf={(id) => names[id] ?? id} freezing={false} blocked={null} onFreeze={vi.fn()} held={held} settlements={settlements} />)
  return screen.getByRole('dialog').textContent!
}
const after = (viewerId: string) => {
  const { container } = render(<WaitingListed rows={[{ id: 'r', from_user_id: 'anna', to_user_id: 'ben', amount: 50, currency: 'GBP' }]} viewerId={viewerId} nameOf={(id) => names[id]!} settlements={settlements} />)
  return container.textContent!
}

describe('the freeze preview', () => {
  it('does not tell a held person to pay', () => {
    const said = preview('anna')
    expect(said).not.toMatch(/You pay/)
    expect(said).toContain('1 payment. Your £50.00 waits for you to confirm the payment from Cal.')
    expect(said).toContain('Your payment to Ben')
    expect(said).toContain('Waits for you to confirm the payment from Cal.')
  })
  it('says to the person to be paid why it waits', () => {
    const said = preview('ben')
    expect(said).toContain('You get £50.00.')
    expect(said).toContain('Anna pays you')
    expect(said).toContain('Waits for Anna to confirm the payment from Cal.')
  })
  it('says it to the person whose money is waiting in their own words', () => {
    expect(preview('cal')).toContain('Waits for Anna to confirm your payment.')
  })
})

describe('after the freeze', () => {
  it('keeps the same line, with the same reason, for everybody but the held person', () => {
    expect(after('ben')).toContain('Anna pays you')
    expect(after('ben')).toContain('Waits for Anna to confirm the payment from Cal.')
    cleanup()
    expect(after('cal')).toContain('Waits for Anna to confirm your payment.')
    cleanup()
    expect(after('anna')).toBe('')
  })
})
