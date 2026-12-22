import { ReactNode } from 'react'
import { PublicShell } from './PublicShell'

interface AuthLayoutProps {
  title: string
  subtitle?: string
  children: ReactNode
}

/** Shared shell for every auth screen (sign in, sign up, forgot and reset password): the bar, the headline, the form. */
export function AuthLayout({ title, subtitle, children }: AuthLayoutProps) {
  return (
    <PublicShell>
      <div>
        <h1 className="break-words text-title text-[var(--text-primary)]">{title}</h1>
        {subtitle && <p className="mt-1 break-words text-body text-[var(--text-secondary)]">{subtitle}</p>}
      </div>
      {children}
    </PublicShell>
  )
}
