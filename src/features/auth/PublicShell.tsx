import type { ReactNode } from 'react'

/** The frame of the pages seen without the app around them: the same bar and page colour as inside. */
export function PublicShell({ children, centred = false }: { children: ReactNode; centred?: boolean }) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--surface-page)]">
      <header className="flex min-h-14 items-center border-b border-[var(--border-subtle)] bg-[var(--surface-bar)] px-4 pt-[env(safe-area-inset-top)]">
        <p className="text-body font-semibold text-[var(--text-primary)]">Trips</p>
      </header>
      <main className={`flex flex-1 flex-col items-center px-4 py-6 ${centred ? 'justify-center' : ''}`}>
        <div className="w-full max-w-md space-y-4">{children}</div>
      </main>
    </div>
  )
}
