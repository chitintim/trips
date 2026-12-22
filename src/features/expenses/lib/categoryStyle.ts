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

/**
 * Chart colours for the donut and bars: the trip hues at the date tile's saturation and lightness, and a neutral for "Other".
 * (The name is from when these were hex codes.) The value is always written beside the mark.
 */
export const CATEGORY_HEX: Record<ExpenseCategory, string> = {
  accommodation: 'hsl(205 48% 40%)',
  transport: 'hsl(250 48% 40%)',
  food: 'hsl(330 48% 40%)',
  activities: 'hsl(275 48% 40%)',
  equipment: 'hsl(305 48% 40%)',
  other: 'var(--border-control)',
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
