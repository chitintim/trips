// @vitest-environment happy-dom
/** The money fields of an expense a person may not change are locked with the reason, instead of failing on save (20261223150000). */
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../../lib/supabase', () => ({ supabase: {} }))

import { OneScreenForm, type OneScreenFormProps } from './OneScreenForm'
import { MONEY_LOCKED_NOTE } from './useMoneyLock'
import { emptyWizardDraft } from './wizardState'

const draft = { ...emptyWizardDraft({ today: '2027-01-05', baseCurrency: 'GBP', currentUserId: 'me', allParticipantIds: ['me'] }), amount: '12', description: 'Dinner', paidBy: 'sam' }
const props: OneScreenFormProps = {
  draft, onChange: () => {}, participants: [], baseCurrency: 'GBP', rateDay: '2027-01-05', today: '2027-01-05', isEdit: true, isSaving: false, onSubmit: () => {}, timelineEvents: [],
  tripStartDate: '2027-01-01', tripEndDate: '2027-01-08', onGoToItemized: () => {}, receiptSlot: null, currentUserId: 'me', onReadAs: () => {},
}

describe('money lock', () => {
  afterEach(cleanup)
  it('locks the amount and says why', () => {
    render(<OneScreenForm {...props} moneyLockedNote={MONEY_LOCKED_NOTE} />)
    expect((screen.getByDisplayValue('12') as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText(MONEY_LOCKED_NOTE)).toBeTruthy()
    expect((screen.getByDisplayValue('Dinner') as HTMLInputElement).disabled).toBe(false)
  })

  it('leaves them open otherwise', () => {
    render(<OneScreenForm {...props} />)
    expect((screen.getByDisplayValue('12') as HTMLInputElement).disabled).toBe(false)
  })
})
