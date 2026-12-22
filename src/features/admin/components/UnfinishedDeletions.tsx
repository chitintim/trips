import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Card } from '../../../components/ui'
import { supabase } from '../../../lib/supabase'
import { deviceZone, formatInstantDay } from '../../../lib/time'
import { requestDeletion } from '../../account/lib/accountApi'

/* account_deletions is not in the generated types yet. */
/* eslint-disable @typescript-eslint/no-explicit-any */

interface Unfinished {
  user_id: string
  started_at: string
  data_removed_at: string | null
  failed_step: 'data' | 'files' | 'sign_in' | null
  name: string | null
}

const STOPPED_AT = { data: 'removing the details', files: 'removing the files', sign_in: 'closing the sign-in' } as const

/** Site admin: account deletions that started and did not finish. Shows nothing when there are none. */
export function UnfinishedDeletions() {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  const stuck = useQuery({
    queryKey: ['unfinished-deletions'],
    retry: false,
    queryFn: async (): Promise<Unfinished[]> => {
      const { data, error } = await (supabase as any).from('account_deletions').select('user_id, started_at, data_removed_at, failed_step').is('finished_at', null).order('started_at')
      if (error) throw error
      const rows = (data ?? []) as Omit<Unfinished, 'name'>[]
      if (!rows.length) return []
      const people = await (supabase as any).from('users').select('id, full_name, email').in('id', rows.map((r) => r.user_id))
      if (people.error) throw people.error
      const names = new Map(((people.data ?? []) as { id: string; full_name: string | null; email: string }[]).map((p) => [p.id, p.full_name || p.email]))
      // once the details are gone there is no name left, only the start of the account's id
      return rows.map((r) => ({ ...r, name: r.data_removed_at ? null : (names.get(r.user_id) ?? null) }))
    },
  })

  if (!stuck.data?.length) return null

  const finish = async (userId: string) => {
    setBusy(userId)
    setFailure(null)
    const result = await requestDeletion({ action: 'resume_deletion', userId })
    if (!result.ok) setFailure(result.message)
    await queryClient.invalidateQueries()
    setBusy(null)
  }

  return (
    <Card className="mt-6 space-y-3 p-4">
      <h2 className="text-base font-semibold text-[var(--text-primary)]">Unfinished account deletions</h2>
      {failure && (
        <p role="alert" className="text-sm text-[var(--text-danger-on-soft)]">
          {failure}
        </p>
      )}
      <ul className="space-y-3">
        {stuck.data.map((d) => (
          <li key={d.user_id} className="flex items-center justify-between gap-3 text-sm text-[var(--text-primary)]">
            <span className="min-w-0">
              {d.name ?? `Account ${d.user_id.slice(0, 8)}`}
              <span className="block text-[var(--text-muted)]">
                Asked {formatInstantDay(d.started_at, deviceZone())}
                {d.failed_step ? `, stopped while ${STOPPED_AT[d.failed_step]}` : ''}.{' '}
                {d.data_removed_at ? 'The details are removed.' : 'Nothing has been removed; they can try again from Profile.'}
              </span>
            </span>
            {d.data_removed_at && (
              <Button type="button" variant="secondary" size="sm" isLoading={busy === d.user_id} disabled={busy !== null} onClick={() => finish(d.user_id)} aria-label={`Finish deleting account ${d.user_id.slice(0, 8)}`}>
                Finish
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}
