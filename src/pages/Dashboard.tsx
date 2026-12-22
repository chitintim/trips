// one-primary: each admin tab and each sheet has one; only one of them is on screen
import { friendlyMessage } from '../lib/errors/friendlyError'
import { addDays, deviceZone, formatDay, isYmd, todayInZone, todayLocal, tripToday } from '../lib/time'
import { dashboardCapacityLabel } from '../lib/capacityText'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../hooks/useAuth'
import { useScrollDirection } from '../hooks/useScrollDirection'
import { useDocumentTitle } from '../hooks/useDocumentTitle'
import { supabase } from '../lib/supabase'
import { appPath } from '../lib/appPath'
import { searchAndPage } from '../features/dashboard/lib/adminPaging'
import { bucketAndSortTrips, invitationDisplayStatus, type InvitationDisplayStatus } from '../features/dashboard/lib/adminConsole'
import {
  Badge,
  Button,
  Card,
  ConfirmDiscardSheet,
  EmptyState,
  Icon,
  Input,
  Modal,
  Select,
  SheetForm,
  Skeleton,
  StatCard,
  Tabs,
  UserAvatar,
  useToast,
} from '../components/ui'
import { ProfileModal } from '../components/ProfileModal'
import { RemoveTestAccounts } from '../features/admin/components/RemoveTestAccounts'
import { ViewUserTripsModal } from '../components/ViewUserTripsModal'
import { ManageInvitationAccountSheet } from '../components/ManageInvitationAccountSheet'
import { MemberDashboard, CreateTripWizard } from '../features/dashboard'
import { AdminAnnouncementsTab } from '../features/announcements'
import { AdminAiUsageTab } from '../features/aiUsage'
import { AdminHealthTab, AdminHealthTabLabel } from '../features/admin'
import { AdminAssistantTab } from '../features/chat/components/AdminAssistantTab'
import { useTrips, useCurrentUserRow, type TripWithCount } from '../lib/queries/useTrip'
import { useCreateInvitation, useDeleteInvitation } from '../lib/queries/useInvitations'
import { useInvitationAdminDetails, type InvitationAdminDetail } from '../lib/queries/useInvitationAdminAccounts'
import { accountStatusBadges } from '../lib/invitationAccountStatus'
import { queryKeys } from '../lib/queries/queryKeys'
import { useFormDraft, useUnsavedChangesGuard } from '../lib/forms'
import { User, Trip } from '../types'
import { DeleteTripSheet, isArchived, useSetTestAccount } from '../features/trip-lifecycle'
import { getTripStatusBadgeVariant, getTripStatusLabel, getTripTiming, isConfirmationEnabled } from '../lib/tripStatus'

type AdminTab = 'health' | 'trips' | 'users' | 'invitations' | 'announcements' | 'aiUsage' | 'assistant'

/**
 * Dashboard page (workstream G rebuild): non-admins get the new
 * MemberDashboard (src/features/dashboard); admins get the Users /
 * Invitations / Trips console rebuilt on the v2 design system. Data layer
 * unchanged — same tables/RPCs as the legacy page (users select,
 * create_invitation RPC, trips + confirmed counts via useTrips).
 */
export function Dashboard() {
  useDocumentTitle()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const scrollDirection = useScrollDirection()
  const [activeTab, setActiveTab] = useState<AdminTab>('health')
  const [profileModalOpen, setProfileModalOpen] = useState(false)

  const { data: currentUser, isLoading } = useCurrentUserRow(user?.id)
  const isAdmin = currentUser?.role === 'admin'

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

  return (
    <div className="min-h-screen bg-[var(--surface-page)]">
      {/* Header */}
      <header
        className={`sticky top-0 z-sticky border-b border-[var(--border-subtle)] bg-[var(--surface-bar)] pt-[env(safe-area-inset-top)] transition-transform duration-300 ease-in-out ${
          scrollDirection === 'down' ? '-translate-y-full' : 'translate-y-0'
        }`}
      >
        <div className={`mx-auto flex min-h-14 items-center justify-between gap-3 px-4 ${isAdmin ? 'max-w-7xl sm:px-6 lg:px-8' : 'max-w-2xl'}`}>
          <div className="flex items-baseline gap-2">
            <h1 className="text-body font-semibold text-[var(--text-primary)]">Trips</h1>
            {isAdmin && <span className="text-meta text-[var(--text-muted)]">Admin</span>}
          </div>
          {currentUser && (
            <button
              type="button"
              onClick={() => setProfileModalOpen(true)}
              aria-label="Profile"
              className="-mr-2 flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[var(--action)]"
            >
              <UserAvatar avatarData={currentUser} size="sm" />
            </button>
          )}
        </div>

        {isAdmin && (
          <div className="border-t border-[var(--border-subtle)] pt-1">
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <Tabs value={activeTab} onChange={(v) => setActiveTab(v as AdminTab)}>
                <Tabs.List>
                  <Tabs.Tab value="health"><AdminHealthTabLabel /></Tabs.Tab>
                  <Tabs.Tab value="trips">Trips</Tabs.Tab>
                  <Tabs.Tab value="users">Users</Tabs.Tab>
                  <Tabs.Tab value="invitations">Invitations</Tabs.Tab>
                  <Tabs.Tab value="announcements">Announcements</Tabs.Tab>
                  <Tabs.Tab value="aiUsage">AI usage</Tabs.Tab>
                  <Tabs.Tab value="assistant">Assistant</Tabs.Tab>
                </Tabs.List>
              </Tabs>
            </div>
          </div>
        )}
      </header>

      {/* Main */}
      <main className={isAdmin ? 'mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8' : 'py-4'}>
        {isAdmin ? (
          <>
            {activeTab === 'health' && <AdminHealthTab />}
            {activeTab === 'trips' && <AdminTripsTab />}
            {activeTab === 'users' && <AdminUsersTab />}
            {activeTab === 'users' && <RemoveTestAccounts />}
            {activeTab === 'invitations' && <AdminInvitationsTab />}
            {activeTab === 'announcements' && <AdminAnnouncementsTab />}
            {activeTab === 'aiUsage' && <AdminAiUsageTab />}
            {activeTab === 'assistant' && <AdminAssistantTab />}
          </>
        ) : (
          <MemberDashboard />
        )}
      </main>

      {currentUser && (
        <ProfileModal
          isOpen={profileModalOpen}
          onClose={() => setProfileModalOpen(false)}
          user={currentUser}
          onUpdate={() => queryClient.invalidateQueries({ queryKey: queryKeys.currentUser(user?.id) })}
        />
      )}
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
  const navigate = useNavigate()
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

      <div className="grid grid-cols-3 gap-3">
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
        <Card noPadding>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-sunken)]">
                <tr>
                  {['Trip', 'Stage', 'Dates', 'Going', ''].map((h, i) => (
                    <th
                      key={i}
                      className="px-4 py-3 text-left text-meta font-semibold text-[var(--text-muted)]"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {buckets.ordered.map((trip) => {
                  const timing = getTripTiming(trip.start_date, trip.end_date, tripToday(trip))
                  return (
                    <tr
                      key={trip.id}
                      className="cursor-pointer transition-colors hover:bg-[var(--surface-sunken)]"
                      onClick={() => navigate(`/${trip.id}`)}
                    >
                      <td className="px-4 py-3">
                        <p className="font-medium text-[var(--text-primary)]">{trip.name}</p>
                        <p className="text-meta text-[var(--text-muted)]">{trip.location}</p>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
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
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-body text-[var(--text-secondary)]">
                        {formatDate(trip.start_date)} – {formatDate(trip.end_date)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-body text-[var(--text-secondary)]">
                        {isConfirmationEnabled(trip)
                          ? dashboardCapacityLabel(trip.confirmed_count, trip.capacity_limit)
                          : '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="flex justify-end gap-2">
                        <Button
                          variant="quiet"
                          size="sm"
                          disabled={isArchived(trip)}
                          title={isArchived(trip) ? 'Archived: unarchive the trip to edit it' : undefined}
                          onClick={(e) => {
                            e.stopPropagation()
                            setEditingTrip(trip)
                            setCreateModalOpen(true)
                          }}
                        >
                          Edit
                        </Button>
                        <Button
                          variant="danger-quiet"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation()
                            setDeletingTrip(trip)
                          }}
                        >
                          Delete trip
                        </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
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
        <div className="flex gap-2">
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
    queryKey: ['adminUsers'] as const,
    queryFn: async (): Promise<User[]> => {
      const { data, error } = await supabase.from('users').select('*').order('created_at', { ascending: false })
      if (error) throw error
      return data || []
    },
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

  const admins = (users ?? []).filter((u) => u.role === 'admin')
  const found = searchAndPage(users ?? [], query, (u) => [u.full_name, u.email, u.role], page)

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-title text-[var(--text-primary)]">Users</h2>
        <p className="text-body text-[var(--text-secondary)]">Everyone with an account, and their trips</p>
      </div>

      <div className="grid grid-cols-2 gap-3">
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
        <Card noPadding>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-sunken)]">
                <tr>
                  {['User', 'Role', 'Trips', 'Joined', ''].map((h, i) => (
                    <th
                      key={i}
                      className="px-4 py-3 text-left text-meta font-semibold text-[var(--text-muted)]"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {found.rows.map((u) => (
                  <tr key={u.id} className="transition-colors hover:bg-[var(--surface-sunken)]">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <UserAvatar avatarData={u} size="sm" />
                        <div className="min-w-0">
                          <p className="break-words font-medium text-[var(--text-primary)]">{u.full_name || 'Unnamed user'}</p>
                          <p className="break-all text-meta text-[var(--text-muted)]">{u.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Badge variant={u.role === 'admin' ? 'info' : 'neutral'} size="sm">
                        {u.role}
                      </Badge>
                      {(u as { is_test?: boolean }).is_test && (
                        <Badge variant="warning" size="sm" className="ml-1">
                          Test
                        </Badge>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-body text-[var(--text-secondary)]">
                      {tripCounts?.get(u.id) ?? 0}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-body text-[var(--text-secondary)]">
                      {formatDate(u.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="flex justify-end gap-2">
                      <Button variant="quiet" size="sm" onClick={() => setSelectedUser(u)}>
                        View trips
                      </Button>
                      {u.role !== 'admin' && (
                        <Button variant="quiet" size="sm" onClick={() => toggleTest(u)} isLoading={setTest.isPending && setTest.variables?.userId === u.id}>
                          {(u as { is_test?: boolean }).is_test ? 'Not a test account' : 'Mark as test'}
                        </Button>
                      )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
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

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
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
        <Card noPadding>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-sunken)]">
                <tr>
                  {['Code', 'Status', 'Account', 'Expires', 'Created', ''].map((h, i) => (
                    <th
                      key={i}
                      className="px-4 py-3 text-left text-meta font-semibold text-[var(--text-muted)]"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {found.rows.map((invitation) => {
                  const status = invitationStatus(invitation)
                  const badge = INVITATION_BADGE[status]
                  return (
                    <tr key={invitation.invitation_id} className="transition-colors hover:bg-[var(--surface-sunken)]">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-body text-[var(--text-primary)]">
                        {invitation.code}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <Badge variant={badge.variant} size="sm">
                          {badge.label}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        {invitation.account_user_id ? (
                          <div className="min-w-0 space-y-1">
                            <p className="break-words font-medium text-[var(--text-primary)]">
                              {invitation.account_full_name || 'Unnamed user'}
                            </p>
                            <p className="break-all text-meta text-[var(--text-muted)]">{invitation.account_email}</p>
                            <div className="flex flex-wrap gap-1">
                              {accountStatusBadges(invitation).map((b) => (
                                <Badge key={b.label} variant={b.variant} size="sm">
                                  {b.label}
                                </Badge>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <span className="text-meta text-[var(--text-muted)]">No account yet</span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-body text-[var(--text-secondary)]">
                        {invitation.expires_at ? formatDate(invitation.expires_at) : 'Never'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-body text-[var(--text-secondary)]">
                        {formatDate(invitation.invitation_created_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="flex flex-wrap justify-end gap-2">
                          {invitation.account_user_id && (
                            <Button variant="quiet" size="sm" onClick={() => setManagingUserId(invitation.account_user_id)}>
                              Manage account
                            </Button>
                          )}
                          <Button variant="quiet" size="sm" onClick={() => copyLink(invitation.code)}>
                            Copy link
                          </Button>
                          <Button variant="danger-quiet" size="sm" onClick={() => setPendingDelete(invitation)}>
                            Delete
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </Card>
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
            <div className="flex justify-end gap-3">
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
          <div className="flex justify-end gap-3">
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
          <div className="grid grid-cols-1 items-end gap-3 min-[360px]:grid-cols-2">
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
