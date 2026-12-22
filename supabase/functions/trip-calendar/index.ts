import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { serviceClient } from '../_shared/supabaseClients.ts'
import { appBaseUrl } from '../_shared/appUrl.ts'
import type { FeedData } from '../_shared/calendar/feed.ts'
import { handleCalendar } from './handler.ts'

const db = serviceClient()

Deno.serve((req) =>
  handleCalendar(req, {
    appBaseUrl: appBaseUrl(),
    async load(tokenHash) {
      // service role: the only caller allowed to run calendar_feed, which checks the link and limits the rows to that person
      const { data, error } = await db.rpc('calendar_feed', { p_token_hash: tokenHash })
      if (error) throw new Error('read failed')
      return (data ?? null) as FeedData | null
    },
  })
)
