// one-primary: "Your trips" holds the one; the header has only quiet controls
import { useElementHeight, useWindowHeight } from '../lib/useElementHeight'
import { stuckHeader } from '../lib/stickiness'
import { Suspense, useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../hooks/useAuth'
import { useScrollDirection } from '../hooks/useScrollDirection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { Icon, UserAvatar } from '../components/ui'
import { MemberDashboard } from '../features/dashboard/components/MemberDashboard'
import { useAdminHealth } from '../features/admin/lib/useAdminHealth'
import { useCurrentUserRow } from '../lib/queries/useTrip'
import { queryKeys } from '../lib/queries/queryKeys'
import { lazyWithRetry } from '../lib/lazyWithRetry'

// Profile reaches into Money and the calendar, so it is fetched when the picture is tapped.
const ProfileModal = lazyWithRetry(() => import('../components/ProfileModal').then((m) => ({ default: m.ProfileModal })))

/**
 * "Your trips", for everybody, the site admin included. The admin also gets a quiet way to the console (`/admin`), with a
 * warning shape when the Health checks say something needs a look. `?profile=…` opens Profile (emails link to their settings so).
 */
export function Dashboard() {
  useDocumentTitle()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const scrollDirection = useScrollDirection()
  const [searchParams, setSearchParams] = useSearchParams()
  const askedForProfile = searchParams.has('profile')
  const [tapped, setTapped] = useState(false)
  const profileOpen = tapped || askedForProfile

  const { data: currentUser } = useCurrentUserRow(user?.id)
  const isAdmin = currentUser?.role === 'admin'
  const { data: health } = useAdminHealth(isAdmin)
  const unwell = !!health && health.overall !== 'green'

  // Kept mounted once used, so that closing it works as it always did.
  const [profileUsed, setProfileUsed] = useState(askedForProfile)
  useEffect(() => {
    if (profileOpen) setProfileUsed(true)
  }, [profileOpen])

  const closeProfile = () => {
    setTapped(false)
    if (askedForProfile) {
      setSearchParams(
        (params) => {
          params.delete('profile')
          return params
        },
        { replace: true }
      )
    }
  }

  // Large text: the header is kept on screen only while it is a small share of the window (stickiness.ts).
  const [headerRef, headerHeight] = useElementHeight()
  const windowHeight = useWindowHeight()
  const sticks = headerHeight === 0 || stuckHeader(headerHeight, windowHeight) > 0

  return (
    <div className="group/page min-h-screen bg-[var(--surface-page)]">
      <header
        ref={headerRef}
        className={`${sticks ? 'sticky top-0' : 'relative'} z-sticky border-b border-[var(--border-subtle)] bg-[var(--surface-bar)] pt-[env(safe-area-inset-top)] transition-transform duration-300 ease-in-out ${
          sticks && scrollDirection === 'down' ? '-translate-y-full' : 'translate-y-0'
        }`}
      >
        <div className="mx-auto flex min-h-14 max-w-[44rem] flex-wrap items-center justify-between gap-x-3 px-4 pb-1 lg:group-has-[[data-two-columns]]/page:max-w-[65.5rem]">
          <h1 className="text-body font-semibold text-[var(--text-primary)]">Trips</h1>
          {currentUser && (
            <div className="ml-auto flex items-center gap-2">
              {isAdmin && (
                <Link
                  to="/admin"
                  aria-label={unwell ? 'Admin, something needs a look' : undefined}
                  className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-control px-2 text-body font-medium text-[var(--text-action)] focus-visible:outline-2 focus-visible:outline-[var(--action)]"
                >
                  Admin
                  {unwell && (
                    <Icon name={health.overall === 'red' ? 'error' : 'warning'} size={20} className={health.overall === 'red' ? 'text-[var(--text-danger)]' : 'text-[var(--text-warn)]'} />
                  )}
                </Link>
              )}
              <button
                type="button"
                onClick={() => setTapped(true)}
                aria-label="Profile"
                aria-haspopup="dialog"
                className="-mr-2 flex h-11 w-11 items-center justify-center rounded-control text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--action)]"
              >
                <UserAvatar avatarData={currentUser} size="sm" />
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="py-4">
        <MemberDashboard />
      </main>

      {currentUser && profileUsed && (
        <Suspense fallback={null}>
          <ProfileModal
            isOpen={profileOpen}
            onClose={closeProfile}
            user={currentUser}
            onUpdate={() => queryClient.invalidateQueries({ queryKey: queryKeys.currentUser(user?.id) })}
          />
        </Suspense>
      )}
    </div>
  )
}
