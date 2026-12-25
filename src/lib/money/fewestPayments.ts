/**
 * The fewest payments that settle everybody: the one function behind Settle up's list and behind "is this person's pay-ask on hold"
 * (`payOnHold`, ./position). Mirrored for the server in supabase/functions/_shared/money/.
 *
 * A greedy match of the largest creditor with the largest debtor.
 */

export interface Person {
  userId: string
  name: string
  netBalance: number // positive = owed, negative = owes
}

export interface Transaction {
  from: string // userId who pays
  to: string // userId who receives
  fromName: string
  toName: string
  amount: number
}

/**
 * Calculate minimum transactions to settle all debts
 *
 * @param people - Array of people with their net balances (major units)
 * @param epsilon - ONE minor unit of the currency, in major units (e.g.
 *   `fromMinorUnits(1, currency)`: 1 for JPY, 0.001 for KWD). The sums are
 *   done in whole minor units and everything of 1 or more is listed: a debt
 *   of exactly one penny is a debt (review 115 section 1.6).
 * @returns Array of transactions that settle all debts with minimum transfers
 */
export function minimizeTransactions(people: Person[], epsilon = 0.01): Transaction[] {
  const transactions: Transaction[] = []

  // Whole minor units: no tolerance, and no float drift.
  const perMajor = Math.round(1 / epsilon)
  const balances = people.map(p => ({
    userId: p.userId,
    name: p.name,
    balance: Math.round(p.netBalance * perMajor)
  }))

  // Separate into creditors (positive balance) and debtors (negative balance)
  // and sort by absolute value. Equal sums go by id, so that the list does not depend on the order the people came in: every screen and the server
  // work out the same rows.
  const byId = (a: { userId: string }, b: { userId: string }) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0)
  const creditors = balances
    .filter(p => p.balance > 0) // positive = owed money
    .sort((a, b) => b.balance - a.balance || byId(a, b)) // largest first

  const debtors = balances
    .filter(p => p.balance < 0) // negative = owes money
    .sort((a, b) => a.balance - b.balance || byId(a, b)) // most negative first

  let i = 0 // creditor index
  let j = 0 // debtor index

  // Greedily match largest creditor with largest debtor
  while (i < creditors.length && j < debtors.length) {
    const creditor = creditors[i]
    const debtor = debtors[j]

    // Calculate how much can be settled in this transaction
    const settlementAmount = Math.min(-debtor.balance, creditor.balance)

    // Create transaction
    transactions.push({
      from: debtor.userId,
      to: creditor.userId,
      fromName: debtor.name,
      toName: creditor.name,
      amount: settlementAmount / perMajor
    })

    // Update balances
    creditor.balance -= settlementAmount
    debtor.balance += settlementAmount

    // Move to next creditor/debtor if current one is settled
    if (creditor.balance === 0) {
      i++
    }
    if (debtor.balance === 0) {
      j++
    }
  }

  return transactions
}
