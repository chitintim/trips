import { ReactNode, useId } from 'react'
import { PublicShell } from './PublicShell'
import { useStepTitle } from './useStepTitle'

interface AuthLayoutProps {
  title: string
  subtitle?: string
  /** Names a step that has replaced the screen: its title takes the focus, and is described by its sentence. */
  step?: string
  /** The id of the step's sentence, when it is not the subtitle. */
  describedBy?: string
  children: ReactNode
}

/** Shared shell for every auth screen (sign in, sign up, forgot and reset password): the bar, the headline, the form. */
export function AuthLayout({ title, subtitle, step, describedBy, children }: AuthLayoutProps) {
  const heading = useStepTitle(step)
  const id = useId()
  return (
    <PublicShell>
      <div>
        <h1 ref={heading} tabIndex={step === undefined ? undefined : -1} aria-describedby={describedBy ?? (step !== undefined && subtitle ? id : undefined)} className="break-words text-title text-[var(--text-primary)] outline-none">
          {title}
        </h1>
        {subtitle && (
          <p id={id} className="mt-1 break-words text-body text-[var(--text-secondary)]">
            {subtitle}
          </p>
        )}
      </div>
      {children}
    </PublicShell>
  )
}
