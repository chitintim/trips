/** The two writes of "How you'd like to be paid", shared with the contract tests. */
import { supabase } from '../../../lib/supabase'
import type { Json } from '../../../types/database.types'
import type { PaymentHandles } from './pay/handles'
import type { buildOtherPaymentDetails } from './paymentPayloads'

export function savePaymentHandles(handles: PaymentHandles) {
  return supabase.rpc('set_payment_handles' as never, { p_handles: handles } as never)
}

/** Answers the changed rows: a write row security turns away has no error and no rows. */
export function saveOtherPaymentDetails(userId: string, payload: ReturnType<typeof buildOtherPaymentDetails>) {
  return supabase.from('users').update({ payment_details: payload as unknown as Json }).eq('id', userId).select('id')
}
