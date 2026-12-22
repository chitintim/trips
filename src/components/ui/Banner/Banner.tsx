import type { ReactNode } from 'react'
import { Icon, type IconName } from '../Icon'
import { IconButton } from '../IconButton'

export interface BannerProps {
  /** neutral: something to know. warn: soon, or not possible now. danger: failed. success: just worked. */
  tone?: 'neutral' | 'warn' | 'danger' | 'success'
  title?: ReactNode
  children?: ReactNode
  /** One outlined or quiet button. */
  action?: ReactNode
  onDismiss?: () => void
  /** 'alert' for something that just went wrong; 'status' for a change; omit for text that was there all along. */
  role?: 'alert' | 'status'
  className?: string
}

const TONE: Record<NonNullable<BannerProps['tone']>, { box: string; ink: string; icon: IconName }> = {
  neutral: { box: 'bg-[var(--surface-sunken)]', ink: 'text-[var(--text-secondary)]', icon: 'info' },
  warn: { box: 'bg-[var(--surface-warn-soft)]', ink: 'text-[var(--text-warn)]', icon: 'warning' },
  danger: { box: 'bg-[var(--surface-danger-soft)]', ink: 'text-[var(--text-danger)]', icon: 'error' },
  success: { box: 'bg-[var(--surface-success-soft)]', ink: 'text-[var(--text-success)]', icon: 'done' },
}

/** A notice in the page or a sheet. No border, one icon, one action. */
export function Banner({ tone = 'neutral', title, children, action, onDismiss, role, className = '' }: BannerProps) {
  const t = TONE[tone]
  return (
    <div role={role} className={`flex items-start gap-3 rounded-card px-4 py-3 ${t.box} ${className}`.trim()}>
      <Icon name={t.icon} className={t.ink} />
      <div className="min-w-0 flex-1 text-pretty text-body text-[var(--text-primary)]">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className="break-words">{children}</div>}
        {action && <div className="mt-2">{action}</div>}
      </div>
      {onDismiss && <IconButton icon="close" label="Dismiss" onClick={onDismiss} className="-my-2 -mr-2" />}
    </div>
  )
}
