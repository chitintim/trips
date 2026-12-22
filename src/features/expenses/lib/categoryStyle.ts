/**
 * Category icon and chart colour, defined once.
 */
import type { ExpenseCategory } from '../types'
import type { IconName } from '../../../components/ui'

export const CATEGORY_ICONS: Record<ExpenseCategory, IconName> = {
  accommodation: 'bed',
  transport: 'car',
  food: 'food',
  activities: 'ticket',
  equipment: 'luggage',
  other: 'package',
}

export const CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  accommodation: 'Accommodation',
  transport: 'Transport',
  food: 'Food',
  activities: 'Activities',
  equipment: 'Equipment',
  other: 'Other',
}

/** Each category keeps its own one of the six trip colours (src/styles/trip-tiles.css): the ring, its legend and any category mark read this. */
export const CATEGORY_COLOR: Record<ExpenseCategory, string> = {
  accommodation: 'var(--trip-1)',
  transport: 'var(--trip-2)',
  food: 'var(--trip-3)',
  activities: 'var(--trip-4)',
  equipment: 'var(--trip-5)',
  other: 'var(--trip-6)',
}

export function categoryColour(category: string | null | undefined): string {
  return CATEGORY_COLOR[(category as ExpenseCategory) ?? 'other'] ?? CATEGORY_COLOR.other
}

export function categoryIcon(category: string | null | undefined): IconName {
  return CATEGORY_ICONS[(category as ExpenseCategory) ?? 'other'] ?? 'package'
}

export function categoryLabel(category: string | null | undefined): string {
  return CATEGORY_LABELS[(category as ExpenseCategory) ?? 'other'] ?? 'Other'
}

export const ALL_CATEGORIES: ExpenseCategory[] = [
  'accommodation',
  'transport',
  'food',
  'activities',
  'equipment',
  'other',
]
