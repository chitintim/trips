import { supabase } from '../../../lib/supabase'
import { clearLocalTraces } from '../../../lib/signOut'
import { appPath } from '../../../lib/appPath'

/** The sign-in account is closed: drop everything this device holds and go to the sign-in screen. */
export async function leaveAfterDeletion(): Promise<void> {
  await clearLocalTraces()
  // local only: the server has already ended every session
  await supabase.auth.signOut({ scope: 'local' })
  window.location.replace(appPath('login'))
}
