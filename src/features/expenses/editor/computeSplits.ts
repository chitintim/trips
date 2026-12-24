/**
 * Pure split computation for the expense editor's split step. All modes
 * funnel through largestRemainderDistribute so splits always sum EXACTLY
 * to the expense amount (plan §10: "All split math via
 * largestRemainderDistribute -- splits MUST sum exactly to amount"), fixing
 * v1's AddExpenseModal bug where equal splits left raw repeating decimals
 * with nothing absorbing the rounding remainder.
 */
import { toMinorUnits, fromMinorUnits, largestRemainderDistribute } from '../../../lib/money'
import { parseDecimalInput } from '../../../lib/money/parseMoneyInput'
import { storedDecimals } from '../../../lib/money/settleSupport'
import { computeNightsWeights, nightsWeightsToWeightArray } from '../lib/nightsWeighting'
import type { TimelineEvent } from '../../../types'
import type { SplitEntry } from './wizardState'
import { minorIn, heldOf } from './heldMoney'
import type { SplitMode } from '../types'

export interface ComputedSplit {
  userId: string
  amountMajor: number
  percentage: number | null
  shares: number | null
}

export interface ComputeSplitsInput {
  mode: SplitMode
  amountMajor: number
  currency: string
  participantIds: string[]
  entries: SplitEntry[]
  /** Only used for mode 'nights' resolution upstream (accommodation weight-by-nights one-tap sets mode to 'shares' with these weights pre-filled) -- kept separate so this function stays pure/synchronous. */
  nightsContext?: {
    events: TimelineEvent[]
    tripStartDate: string
    tripEndDate: string
  }
}

/** What was typed for one person. An amount (custom split) is read as money in the expense's currency; percentages and shares as plain decimals. Comma decimals work; unreadable text counts as 0. */
function parseEntryValue(entries: SplitEntry[], userId: string, kind: 'amount' | 'percent' | 'shares', currency: string): number {
  const entry = entries.find((e) => e.userId === userId)
  const text = entry?.value ?? ''
  if (kind === 'amount') return fromMinorUnits(minorIn(text, entry?.money, currency) ?? 0, currency)
  const r = parseDecimalInput(text, { maxDecimals: kind === 'percent' ? 4 : 2, max: 1_000_000 })
  return r.ok ? r.value : 0
}

/** True when somebody's box holds text that cannot be read as a number (so the split must not be saved as if it were 0). */
export function hasUnreadableEntry(mode: 'custom' | 'percentage' | 'shares', entries: SplitEntry[], participantIds: string[], currency: string): boolean {
  return participantIds.some((id) => {
    const entry = entries.find((e) => e.userId === id)
    const text = entry?.value ?? ''
    if (text.trim() === '') return false
    return mode === 'custom' ? heldOf(text, entry?.money, currency).minor === null : !parseDecimalInput(text, { maxDecimals: mode === 'percentage' ? 4 : 2, max: 1_000_000 }).ok
  })
}

/**
 * Computes final per-participant splits for equal/custom/percentage/shares
 * modes. 'itemized' is NOT handled here -- itemized expenses have no
 * expense_splits rows; they use line items + claims instead (see
 * itemized/ module).
 */
export function computeSplits(input: ComputeSplitsInput): ComputedSplit[] {
  const { mode, amountMajor, currency, participantIds } = input
  // Shared out in the smallest step the database keeps, so that what the screen says is what is stored (a dinar has three places, a stored amount two).
  const places = storedDecimals(currency)
  const totalMinor = Math.round(amountMajor * 10 ** places)
  const major = (minor: number) => minor / 10 ** places

  if (participantIds.length === 0) return []

  if (mode === 'equal') {
    const shares = largestRemainderDistribute(totalMinor, participantIds.map(() => 1))
    return participantIds.map((userId, i) => ({
      userId,
      amountMajor: major(shares[i]),
      percentage: null,
      shares: null,
    }))
  }

  if (mode === 'shares') {
    const weights = participantIds.map((userId) => {
      const w = parseEntryValue(input.entries, userId, 'shares', currency)
      return w > 0 ? w : 1 // default weight 1 if unset/invalid
    })
    const shares = largestRemainderDistribute(totalMinor, weights)
    return participantIds.map((userId, i) => ({
      userId,
      amountMajor: major(shares[i]),
      percentage: null,
      shares: weights[i],
    }))
  }

  if (mode === 'percentage') {
    // Percentages are user-entered and should sum to 100 (validated by the
    // caller/UI before advancing), but we still route the actual money
    // split through largestRemainderDistribute using the percentages as
    // weights so the amounts always sum exactly to the total regardless of
    // rounding in the entered percentages themselves.
    const percents = participantIds.map((userId) => Math.max(0, parseEntryValue(input.entries, userId, 'percent', currency)))
    const shares = largestRemainderDistribute(totalMinor, percents)
    return participantIds.map((userId, i) => ({
      userId,
      amountMajor: major(shares[i]),
      percentage: percents[i],
      shares: null,
    }))
  }

  // mode === 'custom': user-entered exact amounts. These are NOT
  // redistributed (the user's explicit numbers are authoritative) but are
  // still validated to sum to the total by the caller before advancing;
  // this function just converts each entry to a clean amount.
  return participantIds.map((userId) => ({
    userId,
    amountMajor: parseEntryValue(input.entries, userId, 'amount', currency),
    percentage: null,
    shares: null,
  }))
}

export interface CustomSplitValidation {
  isValid: boolean
  sumMajor: number
  targetMajor: number
  deltaMajor: number
}

/** Validates that custom/percentage entries sum to the expected target (amount for custom, 100 for percentage), using minor-unit integer comparison to avoid float epsilon issues. */
export function validateSplitSum(
  mode: 'custom' | 'percentage',
  entries: SplitEntry[],
  participantIds: string[],
  amountMajor: number,
  currency: string
): CustomSplitValidation {
  if (mode === 'percentage') {
    const sum = participantIds.reduce((acc, id) => acc + Math.max(0, parseEntryValue(entries, id, 'percent', currency)), 0)
    const rounded = Math.round(sum * 100) / 100
    return { isValid: Math.abs(rounded - 100) < 0.01, sumMajor: rounded, targetMajor: 100, deltaMajor: rounded - 100 }
  }

  // Each person's typed amount is read to an exact minor-unit integer first; the sum is then integer addition (no float drift).
  const sumMinor = participantIds.reduce((acc, id) => {
    const entry = entries.find((e) => e.userId === id)
    return acc + (minorIn(entry?.value ?? '', entry?.money, currency) ?? 0)
  }, 0)
  const targetMinor = toMinorUnits(amountMajor, currency)
  return {
    isValid: sumMinor === targetMinor,
    sumMajor: fromMinorUnits(sumMinor, currency),
    targetMajor: fromMinorUnits(targetMinor, currency),
    deltaMajor: fromMinorUnits(sumMinor - targetMinor, currency),
  }
}

/**
 * Fresh, mode-appropriate default entries for a JUST-selected split mode
 * (Form & Flow Standard: switching methods must reset/derive that method's
 * inputs sensibly, never carry raw values across semantics). Fixes the bug
 * where switching to Percentage showed each participant's percentage
 * defaulted to the raw item-total amount (e.g. 4200 for a ¥4200 expense) --
 * a leftover from a previous mode's (or the seeded record's) raw value
 * being reused verbatim because nothing reset `splitEntries` on mode
 * change. Called by the split step's mode-change handler; NOT called on
 * initial mount so a user's own in-progress entries for the mode they're
 * already on are never clobbered.
 */
export function defaultEntriesForSplitMode(mode: SplitMode, participantIds: string[]): SplitEntry[] {
  if (participantIds.length === 0) return []

  if (mode === 'percentage') {
    // Equal 100% split, largest-remainder so it sums to EXACTLY 100.00
    // regardless of participant count (33.33/33.33/33.34, never 99.99).
    const hundredthsOfPercent = largestRemainderDistribute(10000, participantIds.map(() => 1))
    return participantIds.map((userId, i) => ({ userId, value: (hundredthsOfPercent[i] / 100).toFixed(2) }))
  }

  if (mode === 'shares') {
    return participantIds.map((userId) => ({ userId, value: '1' }))
  }

  // custom / equal / itemized: no raw value carries a sensible cross-mode
  // meaning, so start blank (equal/itemized don't read entries at all;
  // custom wants the user's own exact numbers, not something inherited).
  return participantIds.map((userId) => ({ userId, value: '' }))
}

/**
 * One-tap "weight by nights present" (plan §10, accommodation only):
 * computes nights-based share entries for the given participants, ready to
 * drop straight into split mode 'shares'.
 */
export function computeNightsWeightSplitEntries(
  participantIds: string[],
  events: TimelineEvent[],
  tripStartDate: string,
  tripEndDate: string
): SplitEntry[] {
  const results = computeNightsWeights(participantIds, events, tripStartDate, tripEndDate)
  const weights = nightsWeightsToWeightArray(results)
  return participantIds.map((userId, i) => ({ userId, value: String(weights[i]) }))
}
