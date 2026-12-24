import { deviceZone, endOfDayInZone, formatInstantDay } from '../../../lib/time'
import { useState } from 'react'
import { ActionRow, Badge, Button, Card, ConfirmDiscardSheet, DataList, EmptyState, Icon, Input, Modal, SheetForm, Skeleton, TextArea, useToast, type DataColumn } from '../../../components/ui'
import { useUnsavedChangesGuard } from '../../../lib/forms'
import { useAuth } from '../../../hooks/useAuth'
import { announcementState, AnnouncementState } from '../lib/visibility'
import {
  AdminAnnouncement,
  useAdminAnnouncements,
  useCreateAnnouncement,
  useDeleteAnnouncement,
  useUpdateAnnouncement,
} from '../lib/useAnnouncements'
import { buildAnnouncementPatch, buildNewAnnouncement } from '../lib/announcementRows'
import { friendlyMessage } from '../../../lib/errors/friendlyError'

const stateBadge: Record<AnnouncementState, { variant: 'success' | 'neutral'; label: string }> = {
  active: { variant: 'success', label: 'Active' },
  scheduled: { variant: 'neutral', label: 'Scheduled' },
  expired: { variant: 'neutral', label: 'Expired' },
}

function formatDate(iso: string): string {
  return formatInstantDay(iso, deviceZone(), { year: true })
}

/** timestamptz for the end of the picked day, so an announcement "ending 2 Aug" runs through 2 Aug. */
function endOfDayIso(dateInput: string): string {
  return endOfDayInZone(dateInput, deviceZone())!.toISOString()
}

interface FormState {
  title: string
  body_md: string
  /** yyyy-MM-dd (native date input). */
  endDate: string
}

const COLUMNS: DataColumn<AdminAnnouncement>[] = [
  {
    key: 'announcement',
    header: 'Announcement',
    phone: 'title',
    cell: (a) => (
      <div className="wrap-anywhere">
        <p className="text-body font-medium text-[var(--text-primary)]">{a.title}</p>
        <p className="text-meta font-normal text-[var(--text-muted)]">{a.body_md}</p>
      </div>
    ),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (a) => {
      const badge = stateBadge[announcementState(a)]
      return (
        <Badge variant={badge.variant} size="sm">
          {badge.label}
        </Badge>
      )
    },
  },
  { key: 'window', header: 'Window', cell: (a) => `${formatDate(a.starts_at)} – ${formatDate(a.ends_at)}` },
  { key: 'dismissed', header: 'Dismissed by', cell: (a) => a.dismissal_count, numeric: true },
]

const emptyForm: FormState = { title: '', body_md: '', endDate: '' }

// one-primary: the page's button and the form sheet's button are never on screen together

/**
 * Dashboard → Announcements tab (admins only — the Dashboard only renders
 * admin tabs for users.role === 'admin', and RLS enforces writes
 * server-side). Minimal CRUD over site_announcements: list with
 * active/scheduled/expired state + how many users dismissed each, create
 * (title, markdown body, end date), edit body/end date, delete.
 */
export function AdminAnnouncementsTab() {
  const { user } = useAuth()
  const { showToast } = useToast()
  const { data: announcements, isLoading } = useAdminAnnouncements(!!user)
  const createAnnouncement = useCreateAnnouncement()
  const updateAnnouncement = useUpdateAnnouncement()
  const deleteAnnouncement = useDeleteAnnouncement()

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<AdminAnnouncement | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [deleting, setDeleting] = useState<AdminAnnouncement | null>(null)

  // what the form held when it opened, so closing asks only after typing
  const [opened, setOpened] = useState<FormState>(emptyForm)
  const { confirmClose, guardProps } = useUnsavedChangesGuard(formOpen && JSON.stringify(form) !== JSON.stringify(opened))

  const openCreate = () => {
    setEditing(null)
    setForm(emptyForm)
    setOpened(emptyForm)
    setFormOpen(true)
  }

  const openEdit = (announcement: AdminAnnouncement) => {
    setEditing(announcement)
    const values = {
      title: announcement.title,
      body_md: announcement.body_md,
      endDate: announcement.ends_at.slice(0, 10),
    }
    setForm(values)
    setOpened(values)
    setFormOpen(true)
  }

  const closeForm = () => {
    setFormOpen(false)
    setEditing(null)
  }

  const saving = createAnnouncement.isPending || updateAnnouncement.isPending

  const handleSubmit = async () => {
    if (!user || saving) return
    try {
      if (editing) {
        await updateAnnouncement.mutateAsync({
          id: editing.id,
          patch: buildAnnouncementPatch(form, endOfDayIso(form.endDate)),
        })
        showToast({ type: 'success', message: 'Announcement updated' })
      } else {
        await createAnnouncement.mutateAsync(buildNewAnnouncement(form, endOfDayIso(form.endDate), user.id))
        showToast({ type: 'success', message: 'Announcement published', description: 'Everyone sees it once on their next visit.' })
      }
      closeForm()
    } catch (err) {
      showToast({ type: 'error', message: 'Save failed', description: friendlyMessage(err) })
    }
  }

  const handleDelete = async () => {
    if (!deleting) return
    try {
      await deleteAnnouncement.mutateAsync(deleting.id)
      showToast({ type: 'success', message: 'Announcement deleted' })
      setDeleting(null)
    } catch (err) {
      showToast({ type: 'error', message: 'Delete failed', description: friendlyMessage(err) })
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton variant="card" height={80} />
        <Skeleton variant="card" height={160} />
      </div>
    )
  }

  const missing =
    !editing && !form.title.trim()
      ? { text: 'Add a title.', field: 'announcement-title' }
      : !form.body_md.trim()
        ? { text: 'Write the announcement.', field: 'announcement-body' }
        : !form.endDate
          ? { text: 'Choose the day it ends.', field: 'announcement-end' }
          : null

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-heading text-[var(--text-primary)]">Site announcements</h2>
          <p className="text-body text-[var(--text-secondary)]">One-time popups every user sees once while active</p>
        </div>
        <Button onClick={openCreate} leftIcon={<Icon name="add" size={20} />}>New announcement</Button>
      </div>

      {!announcements || announcements.length === 0 ? (
        <Card>
          <EmptyState title="No announcements yet" description="Publish one and every user sees it once as a popup while it's active." />
        </Card>
      ) : (
        <DataList
          label="Site announcements"
          columns={COLUMNS}
          rows={announcements}
          rowKey={(a) => a.id}
          actions={(a) => (
            <ActionRow
              danger={
                <Button variant="danger-quiet" size="sm" onClick={() => setDeleting(a)}>
                  Delete
                </Button>
              }
            >
              <Button variant="quiet" size="sm" onClick={() => openEdit(a)}>
                Edit
              </Button>
            </ActionRow>
          )}
        />
      )}

      <Modal isOpen={formOpen} onClose={() => confirmClose(closeForm)} title={editing ? 'Edit announcement' : 'New announcement'} size="md">
        <SheetForm onSubmit={handleSubmit} submitLabel={editing ? 'Save changes' : 'Publish'} pending={saving} missing={missing}>
          {editing ? (
            <p className="break-words text-body font-semibold text-[var(--text-primary)]">{editing.title}</p>
          ) : (
            <Input
              id="announcement-title"
              label="Title"
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Welcome to the new home"
              maxLength={200}
            />
          )}
          <TextArea
            id="announcement-body"
            label="Body (markdown)"
            value={form.body_md}
            onChange={(e) => setForm((f) => ({ ...f, body_md: e.target.value }))}
            rows={6}
            maxLength={5000}
          />
          <Input
            id="announcement-end"
            label="Ends on"
            type="date"
            value={form.endDate}
            onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))}
          />
        </SheetForm>
        <ConfirmDiscardSheet isOpen={guardProps.showConfirm} onKeep={guardProps.onKeep} onDiscard={guardProps.onDiscard} />
      </Modal>

      <Modal
        isOpen={!!deleting}
        onClose={() => setDeleting(null)}
        size="sm"
        title="Delete announcement?"
        footer={
          <div className="flex flex-wrap gap-3">
            <Button type="button" variant="secondary" fullWidth onClick={() => setDeleting(null)} disabled={deleteAnnouncement.isPending}>
              Keep it
            </Button>
            <Button type="button" variant="danger" fullWidth onClick={handleDelete} isLoading={deleteAnnouncement.isPending}>
              Delete
            </Button>
          </div>
        }
      >
        <p className="break-words text-body text-[var(--text-secondary)]">
          "{deleting?.title}" will disappear for everyone, along with who has seen it.
        </p>
      </Modal>
    </div>
  )
}
