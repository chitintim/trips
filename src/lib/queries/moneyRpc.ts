/**
 * Every change to money goes through a database function (20261223150000_money_rpcs.sql): the app never writes expenses, splits, receipt items,
 * claim links, payments or carried-over balances directly, and the database refuses a copy of the app that still tries.
 */
import { callRpc, isMissingRpc, rpcError } from './useExpenses'

/** Calls one money function. Throws an Error carrying the database's plain sentence plus `hint` and `code`. */
export async function moneyRpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await callRpc(fn, args)
  if (error) {
    if (isMissingRpc(error, fn)) throw Object.assign(new Error('Saving is being updated. Wait a minute, reload the page and try again.'), { hint: 'reload' })
    throw rpcError(error)
  }
  return data as T
}
