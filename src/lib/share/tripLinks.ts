import { appPath } from '../appPath'

const here = () => (typeof window === 'undefined' ? '' : window.location.origin)

/** The full address of a trip for a message, e.g. `https://…/<trip>?open=settle`. `open` is a value `resolveOpenParam` knows. */
export function tripLink(tripId: string, open?: string, origin: string = here()): string {
  return `${origin}${appPath(tripId)}${open ? `?open=${open}` : ''}`
}

/** Money with one expense open to read: MoneySpace reads `?expense=<id>` once and removes it. */
export const EXPENSE_PARAM = 'expense'
export const expensePath = (tripId: string, expenseId: string): string => `/${tripId}/money?${EXPENSE_PARAM}=${encodeURIComponent(expenseId)}`
