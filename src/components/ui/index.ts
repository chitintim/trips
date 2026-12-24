// The redesign's shared parts (review/80-DESIGN-BUILD-BRIEF.md, section 1)
export { Icon } from './Icon'
export type { IconName, IconProps } from './Icon'
export { IconButton } from './IconButton'
export type { IconButtonProps } from './IconButton'
export { Row } from './Row'
export type { RowProps, RowTone } from './Row'
export { TickCircle } from './TickCircle'
export type { TickCircleProps } from './TickCircle'
export { Section } from './Section'
export type { SectionProps } from './Section'
export { DateTile } from './DateTile'
export type { DateTileProps } from './DateTile'
export { Money } from './Money'
export type { MoneyProps } from './Money'
export { Banner } from './Banner'
export type { BannerProps } from './Banner'
export { ActionRow } from './ActionRow'
export type { ActionRowProps } from './ActionRow'
export { DataList } from './DataList'
export type { DataListProps, DataColumn } from './DataList'
export { AvatarStack } from './AvatarStack'
export type { AvatarStackProps } from './AvatarStack'
export { Disclosure } from './Disclosure'
export type { DisclosureProps } from './Disclosure'
export { OptionCard } from './OptionCard'
export type { OptionCardProps } from './OptionCard'
export { CheckRow } from './CheckRow'
export type { CheckRowProps } from './CheckRow'
export { CheckGroup } from './CheckGroup'
export type { CheckGroupProps } from './CheckGroup'
export { CardFoot } from './CardFoot'
export { ButtonStack } from './ButtonStack'
export { Note } from './Note'
export type { NoteProps } from './Note'

// Form Components
export { LABEL_CLASS } from './labelClass'
export { Button } from './Button'
export type { MissingField } from './Button'
export type { Blocked } from './blocked'
export { Input } from './Input'
export { TextArea } from './TextArea'
export { Select } from './Select'
export { SheetForm } from './SheetForm'
export type { SheetFormProps } from './SheetForm'

// Layout Components
export { Card } from './Card'
export { Badge } from './Badge'
export { PriceTag } from './PriceTag'
export type { PriceTagProps, PriceTagSize } from './PriceTag'
export { Avatar, UserAvatar } from './Avatar'

// Feedback Components
export { Modal, SheetFooter, SheetDone } from './Modal'
export { Toast, ToastProvider, useToast } from './Toast'
export type { ToastOptions } from './Toast'
export { Spinner } from './Spinner'
export { EmptyState } from './EmptyState'
export { Skeleton } from './Skeleton'

// Navigation / selection
export { Tabs } from './Tabs'
export { SegmentedControl } from './SegmentedControl'
export { Chip } from './Chip'

// Data display
export { ProgressBar } from './ProgressBar'
export { StatCard } from './StatCard'
export { Markdown } from './Markdown'
export type { MarkdownProps } from './Markdown'
export { LinkifiedText } from './LinkifiedText'
export type { LinkifiedTextProps } from './LinkifiedText'

// Social Components
export { SelectionAvatars } from './SelectionAvatars'

// Confirmation System Components
export { ConfirmationStatusBadge } from './ConfirmationStatusBadge'
export { ConditionalDependencyDisplay } from './ConditionalDependencyDisplay'

// Deadline / countdown chip (added by workstream C — reused across
// confirmations, decisions/polls, bookings, waitlist offers)
export { Deadline, getDeadlineUrgency, formatDeadlineLabel } from './Deadline'
export type { DeadlineProps } from './Deadline'

// Form & Flow Standard components (UPGRADE_MASTER_PLAN.md §5)
export { Stepper } from './Stepper'
export type { StepperProps, StepperStep } from './Stepper'
export { ConfirmDiscardSheet } from './ConfirmDiscardSheet'
export type { ConfirmDiscardSheetProps } from './ConfirmDiscardSheet'

// Illustration identity (UX_REDESIGN.md Part 4 "Illustrations")
export {
  ILLUSTRATION_REGISTRY,
  EmptyPlan,
  NoExpenses,
  AllSettled,
  RetroHeader,
  JoinCover,
  NothingToDecide,
  Offline,
  ErrorState,
} from './illustrations'
export type { IllustrationName } from './illustrations'
