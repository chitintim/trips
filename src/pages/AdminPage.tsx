// one-primary: each admin tab and each sheet has one; only one of them is on screen
import { friendlyMessage } from '../lib/errors/friendlyError'
import { addDays, deviceZone, formatDateRange, formatDay, isYmd, todayInZone, todayLocal, tripToday } from '../lib/time'
import { placesCell } from '../features/people/lib/peopleWords'
import { useMemo, useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../hooks/useAuth'
import { useScrollDirection } from '../hooks/useScrollDirection'
import { useElementHeight, useWindowHeight } from '../lib/useElementHeight'
import { stuckHeader } from '../lib/stickiness'
import { DATES_UNDECIDED, datesUndecided } from '../lib/tripDates'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { supabase } from '../lib/supabase'
import { appPath } from '../lib/appPath'
import { searchAndPage } from '../features/dashboard/lib/adminPaging'
import { bucketAndSortTrips, invitationDisplayStatus, type InvitationDisplayStatus } from '../features/dashboard/lib/adminConsole'
import {
  ActionRow,
  Badge,
  Button,
  Card,
  ConfirmDiscardSheet,
  DataList,
  EmptyState,
  Icon,
  Input,
  Modal,
  Row,
  Select,
  SheetForm,
  Skeleton,
  StatCard,
  Tabs,
  UserAvatar,
  useToast,
} from '../components/ui'
import { LoadFailure } from '../components/LoadFailure'
import { ProfileModal } from '../components/ProfileModal'
import { EmailText } from '../features/account/components/EmailText'
import { SignOutRow } from '../features/account/components/SignOutRow'
import { RemoveTestAccounts } from '../features/admin/components/RemoveTestAccounts'
import { ViewUserTripsModal } from '../components/ViewUserTripsModal'
import { ManageInvitationAccountSheet } from '../components/ManageInvitationAccountSheet'
import { CreateTripWizard } from '../features/dashboard/components/CreateTripWizard'
import { AdminAnnouncementsTab } from '../features/announcements'
import { AdminAiUsageTab } from '../features/aiUsage'
import { AdminHealthTab, AdminHealthTabLabel } from '../features/admin'
import { AdminAssistantTab } from '../features/chat/components/AdminAssistantTab'
import { useTrips, useCurrentUserRow, type TripWithCount } from '../lib/queries/useTrip'
import { ADMIN_USERS_KEY, listUsersForAdmin } from '../features/admin/lib/listUsers'
import { useCreateInvitation, useDeleteInvitation } from '../lib/queries/useInvitations'
import { useInvitationAdminDetails, type InvitationAdminDetail } from '../lib/queries/useInvitationAdminAccounts'
import { accountStatusBadges } from '../lib/invitationAccountStatus'
import { queryKeys } from '../lib/queries/queryKeys'
import { useFormDraft, useUnsavedChangesGuard } from '../lib/forms'
import { User, Trip } from '../types'
import { DeleteTripSheet } from '../features/trip-lifecycle/components/DeleteTripSheet'
import { isArchived } from '../features/trip-lifecycle/lib/lifecycle'
import { useSetTestAccount } from '../features/trip-lifecycle/lib/useTripLifecycle'
import { getTripStatusBadgeVariant, getTripStatusLabel, getTripTiming, isConfirmationEnabled } from '../lib/tripStatus'

const ADMIN_TABS = ['health', 'trips', 'users', 'invitations', 'announcements', 'aiUsage', 'assistant'] as const
type AdminTab = (typeof ADMIN_TABS)[number]

/**
 * The site admin's console at /admin. Its code is loaded only here; everybody, the admin included, starts on "Your trips".
 * The open tab is in the address (`?tab=trips`), so a reload keeps it. Same tables and RPCs as before the move.
 */
export function AdminPage() {
  useDocumentTitle('Admin')
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const scrollDirection = useScrollDirection()
  const [searchParams, setSearchParams] = useSearchParams()
  const asked = searchParams.get('tab') as AdminTab | null
  const activeTab: AdminTab = asked && ADMIN_TABS.includes(asked) ? asked : 'health'
  // Replaced, not pushed: Back leaves the console rather than walking through its tabs.
  const setActiveTab = (tab: AdminTab) =>
    setSearchParams(
      (params) => {
        params.set('tab', tab)
        return params
      },
      { replace: true }
    )
  const [profileModalOpen, setProfileModalOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)

  const { data: currentUser, isLoading, error, refetch } = useCurrentUserRow(user?.id)
  // Large text: the header is kept on screen only while it is a small share of the window (stickiness.ts).
  const [headerRef, headerHeight] = useElementHeight()
  const windowHeight = useWindowHeight()
  const sticks = headerHeight === 0 || stuckHeader(headerHeight, windowHeight) > 0

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[var(--surface-page)] p-4">
        <div className="mx-auto max-w-2xl space-y-4 pt-16">
          <Skeleton variant="card" height={180} />
          <Card>
            <Skeleton variant="list" lines={3} />
          </Card>
        </div>
      </div>
    )
  }

  // Not known who this is (no signal, say): say so, rather than sending an admin away.
  if (!currentUser) {
    return (
      <div className="min-h-screen bg-[var(--surface-page)] p-4">
        <LoadFailure error={error} onRetry={() => void refetch()} />
      </div>
    )
  }

  // A database without `get_my_profile` gives no role: not known is not the same as "not an admin".
  if (currentUser.role === undefined) {
    return (
      <div className="min-h-screen space-y-3 bg-[var(--surface-page)] p-4">
        <p className="text-body text-[var(--text-secondary)]">The admin pages aren't available just now.</p>
        <Link to="/" className="inline-flex min-h-11 items-center text-body font-medium text-[var(--text-action)]">
          Your trips
        </Link>
      </div>
    )
  }

  if (currentUser.role !== 'admin') return <Navigate to="/" replace />

  return (
    <div className="min-h-screen bg-[var(--surface-page)]">
      {/* Header. On a phone it is long (the places wrap), so there it scrolls away with the page. */}
      <header
        ref={headerRef}
        className={`border-b border-[var(--border-subtle)] bg-[var(--surface-bar)] pt-[env(safe-area-inset-top)] transition-transform duration-300 ease-in-out ${
          sticks ? `md:sticky md:top-0 md:z-sticky ${scrollDirection === 'down' ? 'md:-translate-y-full' : ''}` : ''
        }`}
      >
        <div className="mx-auto flex min-h-14 max-w-7xl flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 pb-1 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Link
              to="/"
              className="-ml-2 inline-flex min-h-11 items-center gap-1 rounded-control px-2 text-body font-medium text-[var(--text-action)] focus-visible:outline-2 focus-visible:outline-[var(--action)]"
            >
              <Icon name="back" size={20} />
              Your trips
            </Link>
            <h1 className="text-body font-semibold text-[var(--text-primary)]">Admin</h1>
          </div>
          <div className="flex items-center gap-2">
            {/* In words on the admin screens: the picture beside it does not say that signing out is behind it. */}
            <SignOutRow asButton />
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              aria-label="Profile"
              aria-haspopup="dialog"
              className="-mr-2 flex h-11 w-11 items-center justify-center rounded-control text-[var(--text-secondary)] focus-visible:outline-2 focus-visible:outline-[var(--action)]"
            >
              <UserAvatar avatarData={currentUser} size="sm" />
            </button>
          </div>
        </div>

        <div className="border-t border-[var(--border-subtle)] pt-1">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <Tabs value={activeTab} onChange={(v) => setActiveTab(v as AdminTab)}>
              <Tabs.List wrap>
                <Tabs.Tab value="health"><AdminHealthTabLabel /></Tabs.Tab>
                <Tabs.Tab value="trips">Trips</Tabs.Tab>
                <Tabs.Tab value="users">Users</Tabs.Tab>
                <Tabs.Tab value="invitations">
                  <span className="md:hidden">Invites</span>
                  <span className="max-md:hidden">Invitations</span>
                </Tabs.Tab>
                <Tabs.Tab value="announcements">Announcements</Tabs.Tab>
                <Tabs.Tab value="aiUsage">AI usage</Tabs.Tab>
                <Tabs.Tab value="assistant">Assistant</Tabs.Tab>
              </Tabs.List>
            </Tabs>
          </div>
        </div>
      </header>

      {/* Main */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {activeTab === 'health' && <AdminHealthTab />}
        {activeTab === 'trips' && <AdminTripsTab />}
        {activeTab === 'users' && <AdminUsersTab />}
        {activeTab === 'users' && <RemoveTestAccounts />}
        {activeTab === 'invitations' && <AdminInvitationsTab />}
        {activeTab === 'announcements' && <AdminAnnouncementsTab />}
        {activeTab === 'aiUsage' && <AdminAiUsageTab />}
        {activeTab === 'assistant' && <AdminAssistantTab />}
      </main>

      {accountOpen && (
        <Modal isOpen onClose={() => setAccountOpen(false)} size="sm" title={currentUser.full_name || currentUser.email}>
          <div className="space-y-3">
            <Card noPadding>
              <Row
                leading={<Icon name="person" />}
                title="Profile and settings"
                aria-haspopup="dialog"
                onClick={() => {
                  setAccountOpen(false)
                  setProfileModalOpen(true)
                }}
              />
            </Card>
            <SignOutRow />
          </div>
        </Modal>
      )}

      <ProfileModal
        isOpen={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        user={currentUser}
        onUpdate={() => queryClient.invalidateQueries({ queryKey: queryKeys.currentUser(user?.id) })}
      />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Shared: date-bucketed trip ordering (ongoing → upcoming → past), matching
// the legacy Dashboard's sort exactly.
// ---------------------------------------------------------------------------

/** A date column as it is; a timestamp as the day it was on this device. */
function formatDate(date: string): string {
  return formatDay(isYmd(date) ? date : todayInZone(date, deviceZone()), { year: true })
}

// ---------------------------------------------------------------------------
// Trips tab (admin)
// ---------------------------------------------------------------------------

function AdminTripsTab() {
  const { data: trips, isLoading } = useTrips()
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [editingTrip, setEditingTrip] = useState<Trip | null>(null)
  const [deletingTrip, setDeletingTrip] = useState<Trip | null>(null)
  const queryClient = useQueryClient()

  const buckets = useMemo(() => bucketAndSortTrips<TripWithCount>(trips ?? []), [trips])

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton variant="card" height={80} />
        <Skeleton variant="card" height={160} />
      </div>
    )
  }

  const openCreate = () => {
    setEditingTrip(null)
    setCreateModalOpen(true)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-title text-[var(--text-primary)]">Trips</h2>
          <p className="text-body text-[var(--text-secondary)]">Every trip on the platform</p>
        </div>
        <Button variant={buckets.ordered.length === 0 ? 'secondary' : 'primary'} leftIcon={<Icon name="add" size={20} />} onClick={openCreate}>
          Create trip
        </Button>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,5rem),1fr))] gap-3">
        <StatCard label="Ongoing" value={String(buckets.ongoing.length)} icon={<Icon name="mountain" />} size="sm" />
        <StatCard label="Upcoming" value={String(buckets.upcoming.length)} icon={<Icon name="plan" />} size="sm" />
        <StatCard label="Past" value={String(buckets.past.length)} icon={<Icon name="flag" />} size="sm" />
      </div>

      {buckets.ordered.length === 0 ? (
        <Card>
          <Card.Content className="py-12">
            <EmptyState
              title="No trips yet"
              description="Create the first trip to start organising an adventure."
              action={<Button onClick={openCreate}>Create your first trip</Button>}
            />
          </Card.Content>
        </Card>
      ) : (
        <DataList
          label="Trips"
          rows={buckets.ordered}
          rowKey={(trip) => trip.id}
          columns={[
            {
              key: 'trip',
              header: 'Trip',
              phone: 'title',
              cell: (trip) => (
                <>
                  <Link to={`/${trip.id}`} className="inline-flex min-h-11 min-w-11 items-center font-medium text-[var(--text-action)] underline focus-visible:outline-2 focus-visible:outline-[var(--action)]">
                    {trip.name}
                  </Link>
                  <span className="block text-meta font-normal text-[var(--text-muted)]">{trip.location}</span>
                </>
              ),
            },
            {
              key: 'stage',
              header: 'Stage',
              cell: (trip) => {
                const timing = getTripTiming(trip.start_date, trip.end_date, tripToday(trip))
                return (
                  <span className="inline-flex flex-wrap gap-1">
                    <Badge variant={getTripStatusBadgeVariant(trip.status)} size="sm">
                      {getTripStatusLabel(trip.status)}
                    </Badge>
                    {isArchived(trip) && (
                      <Badge variant="neutral" size="sm">
                        Archived
                      </Badge>
                    )}
                    {timing && (
                      <Badge variant={timing.variant} size="sm">
                        {timing.label}
                      </Badge>
                    )}
                  </span>
                )
              },
            },
            {
              key: 'dates',
              header: 'Dates',
              cell: (trip) => (
                <>{datesUndecided(trip) ? DATES_UNDECIDED : formatDateRange(trip.start_date, trip.end_date)}</>
              ),
            },
            {
              key: 'going',
              header: 'Going',
              numeric: true,
              cell: (trip) => (isConfirmationEnabled(trip) ? placesCell(trip.confirmed_count, trip.capacity_limit) : '—'),
            },
          ]}
          actions={(trip) => (
            <ActionRow
              className="md:flex-nowrap md:justify-end"
              danger={
                <Button variant="danger-quiet" size="sm" className="whitespace-nowrap" aria-haspopup="dialog" onClick={() => setDeletingTrip(trip)}>
                  Delete trip…
                </Button>
              }
            >
              <Button
                variant="quiet"
                size="sm"
                disabled={isArchived(trip)}
                title={isArchived(trip) ? 'Archived: unarchive the trip to edit it' : undefined}
                onClick={() => {
                  setEditingTrip(trip)
                  setCreateModalOpen(true)
                }}
              >
                Edit
              </Button>
            </ActionRow>
          )}
        />
      )}

      {deletingTrip && (
        <DeleteTripSheet key={deletingTrip.id} tripId={deletingTrip.id} tripName={deletingTrip.name} onClose={() => setDeletingTrip(null)} onDeleted={() => setDeletingTrip(null)} />
      )}

      <CreateTripWizard
        isOpen={createModalOpen}
        onClose={() => {
          setCreateModalOpen(false)
          setEditingTrip(null)
        }}
        onSuccess={() => queryClient.invalidateQueries({ queryKey: queryKeys.trips() })}
        editTrip={editingTrip}
      />
    </div>
  )
}

/** "No users match" / "21–40 of 45" with Previous and Next, under a searched admin list. */
function AdminPager({ found, noun, onPage }: { found: { rows: unknown[]; total: number; page: number; pages: number }; noun: string; onPage: (page: number) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-body text-[var(--text-muted)]" role="status">
        {found.total === 0 ? `No ${noun} match your search.` : `${found.total} ${noun} · page ${found.page} of ${found.pages}`}
      </p>
      {found.pages > 1 && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" disabled={found.page <= 1} onClick={() => onPage(found.page - 1)}>
            Previous
          </Button>
          <Button variant="secondary" size="sm" disabled={found.page >= found.pages} onClick={() => onPage(found.page + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Users tab (admin)
// ---------------------------------------------------------------------------

function AdminUsersTab() {
  const { data: users, isLoading } = useQuery({
    queryKey: ADMIN_USERS_KEY,
    queryFn: listUsersForAdmin,
  })

  // Trips-per-user badge: one lightweight membership query, counted client-side.
  const { data: tripCounts } = useQuery({
    queryKey: ['adminUserTripCounts'] as const,
    queryFn: async (): Promise<Map<string, number>> => {
      const { data, error } = await supabase.from('trip_participants').select('user_id')
      if (error) throw error
      const counts = new Map<string, number>()
      for (const row of data || []) counts.set(row.user_id, (counts.get(row.user_id) ?? 0) + 1)
      return counts
    },
  })

  const [selectedUser, setSelectedUser] = useState<User | null>(null)
  const setTest = useSetTestAccount()
  const { showToast } = useToast()
  const toggleTest = async (u: User & { is_test?: boolean }) => {
    try {
      await setTest.mutateAsync({ userId: u.id, isTest: !u.is_test })
      showToast({ type: 'success', message: u.is_test ? 'No longer a test account' : 'Marked as a test account' })
    } catch (err) {
      showToast({ type: 'error', message: friendlyMessage(err) })
    }
  }
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton variant="card" height={80} />
        <Skeleton variant="list" lines={5} />
      </div>
    )
  }

  if (users === null) return <p className="text-body text-[var(--text-secondary)]">The list of users isn't available just now.</p>

  const admins = (users ?? []).filter((u) => u.role === 'admin')
  const found = searchAndPage(users ?? [], query, (u) => [u.full_name, u.email, u.role], page)

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-title text-[var(--text-primary)]">Users</h2>
        <p className="text-body text-[var(--text-secondary)]">Everyone with an account, and their trips</p>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3">
        <StatCard label="Users" value={String(users?.length ?? 0)} icon={<Icon name="people" />} size="sm" />
        <StatCard label="Admins" value={String(admins.length)} icon={<Icon name="shield" />} size="sm" />
      </div>

      {(users ?? []).length === 0 ? (
        <Card>
          <Card.Content className="py-12">
            <EmptyState title="No users yet" description="New signups will appear here." />
          </Card.Content>
        </Card>
      ) : (
        <>
        <Input
          type="search"
          label="Search users"
          placeholder="Name, email or role"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setPage(1)
          }}
        />
        <DataList
          label="Users"
          rows={found.rows}
          rowKey={(u) => u.id}
          columns={[
            {
              key: 'user',
              header: 'User',
              phone: 'title',
              cell: (u) => (
                <div className="@container flex flex-wrap items-center gap-3">
                  <UserAvatar avatarData={u} size="sm" />
                  {/* At large text a long name takes some of the card's padding rather than break a word. */}
                  <div className="min-w-[min(100%,8em)] flex-1 @max-[8em]:-mx-[12px]">
                    <p className="break-words font-medium">{u.full_name || 'Unnamed user'}</p>
                    <p className="break-words text-meta font-normal text-[var(--text-muted)]">{u.email && <EmailText email={u.email} />}</p>
                  </div>
                </div>
              ),
            },
            {
              key: 'role',
              header: 'Role',
              cell: (u) => (
                <span className="inline-flex flex-wrap gap-1">
                  <Badge variant={u.role === 'admin' ? 'info' : 'neutral'} size="sm">
                    {u.role}
                  </Badge>
                  {(u as { is_test?: boolean }).is_test && (
                    <Badge variant="warning" size="sm">
                      Test
                    </Badge>
                  )}
                </span>
              ),
            },
            { key: 'trips', header: 'Trips', numeric: true, cell: (u) => tripCounts?.get(u.id) ?? 0 },
            { key: 'joined', header: 'Joined', cell: (u) => <span className="whitespace-nowrap">{formatDate(u.created_at)}</span> },
          ]}
          actions={(u) => (
            <ActionRow className="md:justify-end">
              <Button variant="quiet" size="sm" onClick={() => setSelectedUser(u)}>
                View trips
              </Button>
              {u.role !== 'admin' && (
                <Button variant="quiet" size="sm" onClick={() => toggleTest(u)} isLoading={setTest.isPending && setTest.variables?.userId === u.id}>
                  {(u as { is_test?: boolean }).is_test ? 'Not a test account' : 'Mark as test'}
                </Button>
              )}
            </ActionRow>
          )}
        />
        <AdminPager found={found} noun="users" onPage={setPage} />
        </>
      )}

      {selectedUser && <ViewUserTripsModal isOpen onClose={() => setSelectedUser(null)} user={selectedUser} />}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Invitations tab (admin)
// ---------------------------------------------------------------------------

function invitationStatus(inv: InvitationAdminDetail): InvitationDisplayStatus {
  return invitationDisplayStatus(inv)
}

const INVITATION_BADGE: Record<string, { label: string; variant: 'success' | 'warning' | 'error' | 'neutral' }> = {
  active: { label: 'Active', variant: 'success' },
  pending_verification: { label: 'Pending email', variant: 'warning' },
  completed: { label: 'Completed', variant: 'neutral' },
  expired: { label: 'Expired', variant: 'error' },
}

function invitationLink(code: string): string {
  // Invitation links open the PUBLIC trip teaser first (UX_REDESIGN Part 2
  // "Invite → join funnel"); the teaser hands off to /signup?code=….
  return `${window.location.origin}${appPath(`join/${code}`)}`
}

function AdminInvitationsTab() {
  const { showToast } = useToast()
  // The admin-details RPC is a superset of the plain `invitations` table
  // (same columns plus the account it produced), so it's the sole data
  // source for this table -- see useInvitationAdminAccounts.ts.
  const { data: invitations, isLoading } = useInvitationAdminDetails()
  const { data: trips } = useTrips()
  const deleteInvitation = useDeleteInvitation()
  const [createOpen, setCreateOpen] = useState(false)
  const [createKey, setCreateKey] = useState(0)
  const [pendingDelete, setPendingDelete] = useState<InvitationAdminDetail | null>(null)
  const [managingUserId, setManagingUserId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)

  const counts = useMemo(() => {
    const c = { active: 0, pending_verification: 0, completed: 0, expired: 0 }
    for (const inv of invitations ?? []) c[invitationStatus(inv)]++
    return c
  }, [invitations])

  const managingDetail = (invitations ?? []).find((inv) => inv.account_user_id === managingUserId) ?? null
  const found = searchAndPage(invitations ?? [], query, (inv) => [inv.code, inv.account_full_name, inv.account_email, INVITATION_BADGE[invitationStatus(inv)].label], page)

  const copyLink = async (code: string) => {
    try {
      await navigator.clipboard.writeText(invitationLink(code))
      showToast({ type: 'success', message: 'Invitation link copied' })
    } catch {
      showToast({ type: 'error', message: "Couldn't copy link" })
    }
  }

  const handleDelete = async () => {
    if (!pendingDelete) return
    try {
      await deleteInvitation.mutateAsync(pendingDelete.invitation_id)
      showToast({ type: 'success', message: 'Invitation deleted' })
      setPendingDelete(null)
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't delete invitation", description: (err as Error).message })
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton variant="card" height={80} />
        <Skeleton variant="list" lines={4} />
      </div>
    )
  }

  const openCreate = () => {
    setCreateKey((k) => k + 1)
    setCreateOpen(true)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-title text-[var(--text-primary)]">Invitations</h2>
          <p className="text-body text-[var(--text-secondary)]">Codes that let new people join</p>
        </div>
        <Button variant={(invitations ?? []).length === 0 ? 'secondary' : 'primary'} leftIcon={<Icon name="add" size={20} />} onClick={openCreate}>
          Create invitation
        </Button>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7rem),1fr))] gap-3 md:grid-cols-4">
        <StatCard label="Active" value={String(counts.active)} icon={<Icon name="clock" />} size="sm" />
        <StatCard label="Pending email" value={String(counts.pending_verification)} icon={<Icon name="mail" />} size="sm" />
        <StatCard label="Completed" value={String(counts.completed)} icon={<Icon name="done" />} size="sm" />
        <StatCard label="Expired" value={String(counts.expired)} icon={<Icon name="clock" />} size="sm" />
      </div>

      {(invitations ?? []).length === 0 ? (
        <Card>
          <Card.Content className="py-12">
            <EmptyState
              title="No invitations yet"
              description="Create an invitation code so new people can sign up and join a trip."
              action={<Button onClick={openCreate}>Create first invitation</Button>}
            />
          </Card.Content>
        </Card>
      ) : (
        <>
        <Input
          type="search"
          label="Search invitations"
          placeholder="Code, name, email or status"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setPage(1)
          }}
        />
        <DataList
          label="Invitations"
          rows={found.rows}
          rowKey={(invitation) => invitation.invitation_id}
          columns={[
            { key: 'code', header: 'Code', phone: 'title', cell: (invitation) => <span className="break-all font-mono md:break-normal md:whitespace-nowrap">{invitation.code}</span> },
            {
              key: 'status',
              header: 'Status',
              cell: (invitation) => {
                const badge = INVITATION_BADGE[invitationStatus(invitation)]
                return (
                  <Badge variant={badge.variant} size="sm">
                    {badge.label}
                  </Badge>
                )
              },
            },
            {
              key: 'account',
              header: 'Account',
              phone: 'block',
              cell: (invitation) =>
                invitation.account_user_id ? (
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-start gap-2 md:flex-wrap">
                      <p className="min-w-0 break-words font-medium">{invitation.account_full_name || 'Unnamed user'}</p>
                      {accountStatusBadges(invitation).map((b) => (
                        <Badge key={b.label} variant={b.variant} size="sm">
                          {b.label}
                        </Badge>
                      ))}
                    </div>
                    <p className="break-all text-meta text-[var(--text-muted)]">{invitation.account_email}</p>
                  </div>
                ) : (
                  <span className="text-meta text-[var(--text-muted)]">No account yet</span>
                ),
            },
            {
              key: 'expires',
              header: 'Expires',
              cell: (invitation) => <span className="lg:whitespace-nowrap">{invitation.expires_at ? formatDate(invitation.expires_at) : 'Never'}</span>,
            },
            { key: 'created', header: 'Created', cell: (invitation) => <span className="lg:whitespace-nowrap">{formatDate(invitation.invitation_created_at)}</span> },
          ]}
          actions={(invitation) => (
            <ActionRow
              className="max-[360px]:[&_button]:!px-1 md:justify-end lg:flex-nowrap lg:[&_div]:flex-nowrap lg:[&_button]:whitespace-nowrap"
              danger={
                <Button variant="danger-quiet" size="sm" aria-haspopup="dialog" onClick={() => setPendingDelete(invitation)}>
                  Delete…
                </Button>
              }
            >
              {invitation.account_user_id && (
                <Button variant="quiet" size="sm" aria-label="Manage account" onClick={() => setManagingUserId(invitation.account_user_id)}>
                  Manage
                </Button>
              )}
              <Button variant="quiet" size="sm" onClick={() => copyLink(invitation.code)}>
                Copy link
              </Button>
            </ActionRow>
          )}
        />
        <AdminPager found={found} noun="invitations" onPage={setPage} />
        </>
      )}

      <CreateInvitationSheet key={createKey} isOpen={createOpen} onClose={() => setCreateOpen(false)} trips={trips ?? []} />

      {pendingDelete && (
        <Modal isOpen onClose={() => setPendingDelete(null)} size="sm" title="Delete this invitation?">
          <div className="space-y-4">
            <p className="break-words text-body text-[var(--text-secondary)]">
              {invitationStatus(pendingDelete) === 'active'
                ? `"${pendingDelete.code}" is still active and can be used to sign up — once deleted, the code stops working.`
                : `Delete ${invitationStatus(pendingDelete).replace(/_/g, ' ')} invitation "${pendingDelete.code}"? This can't be undone.`}
            </p>
            <div className="flex flex-wrap justify-end gap-3">
              <Button variant="quiet" onClick={() => setPendingDelete(null)}>
                Keep it
              </Button>
              <Button variant="danger" onClick={handleDelete} isLoading={deleteInvitation.isPending}>
                Delete invitation
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {managingUserId && (
        <ManageInvitationAccountSheet
          key={managingUserId}
          isOpen
          onClose={() => setManagingUserId(null)}
          detail={managingDetail}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Create-invitation sheet (Form & Flow Standard): trip + expiry, then the
// created code with a one-tap copy-link. Same create_invitation RPC as the
// legacy modal, via the shared hook.
// ---------------------------------------------------------------------------

interface InvitationFormValues {
  tripId: string
  expiresInDays: string
}

function CreateInvitationSheet({ isOpen, onClose, trips }: { isOpen: boolean; onClose: () => void; trips: Trip[] }) {
  const { showToast } = useToast()
  const createInvitation = useCreateInvitation()
  const [createdCode, setCreatedCode] = useState<string | null>(null)

  const initial: InvitationFormValues = { tripId: '', expiresInDays: '7' }
  const { values, updateField, clearDraft } = useFormDraft<InvitationFormValues>('admin-create-invitation', initial)
  const isDirty = !createdCode && JSON.stringify(values) !== JSON.stringify(initial)
  const { confirmClose, guardProps } = useUnsavedChangesGuard(isOpen && isDirty)
  const handleClose = () => confirmClose(onClose)

  const handleCreate = async () => {
    if (!values.tripId) return
    const expiresAt = new Date()
    expiresAt.setDate(expiresAt.getDate() + parseInt(values.expiresInDays, 10))
    try {
      const data = await createInvitation.mutateAsync({ tripId: values.tripId, expiresAt: expiresAt.toISOString() })
      setCreatedCode((data as { code: string }).code)
      clearDraft()
    } catch (err) {
      showToast({ type: 'error', message: "Couldn't create invitation", description: (err as Error).message })
    }
  }

  const handleCopyCreated = async () => {
    if (!createdCode) return
    try {
      await navigator.clipboard.writeText(invitationLink(createdCode))
      showToast({ type: 'success', message: 'Invitation link copied' })
      onClose()
    } catch {
      showToast({ type: 'error', message: "Couldn't copy link" })
    }
  }

  return (
    <Modal isOpen={isOpen} onClose={createdCode ? onClose : handleClose} size="md" title="Create invitation">
      {createdCode ? (
        <div className="space-y-4">
          <div className="rounded-card bg-[var(--surface-sunken)] p-4 text-center">
            <p className="text-meta text-[var(--text-muted)]">Invitation code</p>
            <p className="mt-1 break-all font-mono text-title text-[var(--text-primary)]">{createdCode}</p>
            <p className="mt-2 break-all text-meta text-[var(--text-muted)]">{invitationLink(createdCode)}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-3">
            <Button variant="quiet" onClick={onClose}>
              Done
            </Button>
            <Button leftIcon={<Icon name="copy" size={20} />} onClick={handleCopyCreated}>
              Copy link
            </Button>
          </div>
        </div>
      ) : (
        <SheetForm
          onSubmit={handleCreate}
          submitLabel="Create invitation"
          pending={createInvitation.isPending}
          missing={values.tripId ? null : { text: 'Pick a trip for the invitation.', field: 'invite-trip' }}
          autoFocusSingleField={false}
        >
          <Select
            id="invite-trip"
            label="Trip"
            value={values.tripId}
            onChange={(e) => updateField('tripId', e.target.value)}
            options={[
              { value: '', label: 'Choose a trip…', disabled: true },
              ...trips.map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
          <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] items-end gap-3">
            <Select
              label="Expires in"
              value={values.expiresInDays}
              onChange={(e) => updateField('expiresInDays', e.target.value)}
              options={[
                { value: '1', label: '1 day' },
                { value: '3', label: '3 days' },
                { value: '7', label: '7 days' },
                { value: '14', label: '14 days' },
                { value: '30', label: '30 days' },
              ]}
            />
            <Input
              label="Expiry date"
              value={formatDate(addDays(todayLocal(), parseInt(values.expiresInDays, 10)))}
              disabled
            />
          </div>
        </SheetForm>
      )}

      <ConfirmDiscardSheet
        isOpen={guardProps.showConfirm}
        onKeep={guardProps.onKeep}
        onDiscard={() => {
          clearDraft()
          guardProps.onDiscard()
        }}
      />
    </Modal>
  )
}
