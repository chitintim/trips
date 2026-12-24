import { supabase } from '../../../lib/supabase'
import { clearLocalTraces } from '../../../lib/signOut'
import { appPath } from '../../../lib/appPath'
import { beginSignOut } from '../../../lib/auth/authStore'
import { forgetSavedCopies } from '../../../lib/offline/forget'

/** The sign-in account is closed: drop everything this device holds and go to the sign-in screen. */
export async function leaveAfterDeletion(): Promise<void> {
  beginSignOut()
  await clearLocalTraces()
  // local only: the server has already ended every session
  await supabase.auth.signOut({ scope: 'local' })
  // Again, now that the sign-in is off the device: until then another open tab could still save a copy.
  await forgetSavedCopies()
  window.location.replace(appPath('login'))
}
