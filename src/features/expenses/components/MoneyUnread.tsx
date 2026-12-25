import { ExpenseFetchErrorState } from './ExpenseFetchErrorState'

/** In place of anything that would say what is owed, or ask for it, when what it is made from could not be read. */
export function MoneyUnread({ carriedFailed, onRetry }: { carriedFailed: boolean; onRetry: () => void }) {
  return <ExpenseFetchErrorState label={carriedFailed ? 'the balances from other trips' : 'expenses'} onRetry={onRetry} />
}
