import { useState } from 'react'
import { Button, Card, Icon, Modal, Row, useToast } from '../../../components/ui'
import { signOutAndLeave } from '../../../lib/signOut'
import { forgetJustSignedOut, markJustSignedOut } from '../../auth/lib/justSignedOut'
import { useKeptExpenseCount } from '../../expenses/lib/keptExpenses'

/** Profile: the last line. On the admin screens it is a button in the header (`asButton`). Signing out asks once. */
export function SignOutRow({ asButton = false }: { asButton?: boolean }) {
  const { showToast } = useToast()
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)
  // Expenses written without signal live only on this phone: signing out throws them away.
  const kept = useKeptExpenseCount()
  const confirm = kept > 0 ? 'Sign out anyway' : 'Sign out'

  const signOut = async () => {
    setSigningOut(true)
    markJustSignedOut()
    try {
      // Clears this device's saved traces of the person, signs out, and replaces the page with the login page.
      const { error } = await signOutAndLeave()
      if (error) throw error
    } catch {
      forgetJustSignedOut()
      setSigningOut(false)
      showToast({ type: 'error', message: "Couldn't sign you out", description: 'Check your connection and try again.' })
    }
  }

  return (
    <>
      {asButton ? (
        <Button type="button" variant="quiet" size="sm" data-admin-sign-out="" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          Sign out
        </Button>
      ) : (
        <Card noPadding>
          <Row leading={<Icon name="leave" />} title="Sign out" chevron={false} aria-haspopup="dialog" onClick={() => setOpen(true)} />
        </Card>
      )}
      {open && (
        <Modal
          isOpen
          onClose={() => !signingOut && setOpen(false)}
          closeDisabled={signingOut}
          size="sm"
          title="Sign out?"
          footer={
            <div className="flex flex-wrap gap-3">
              <Button type="button" variant="secondary" fullWidth onClick={() => setOpen(false)} disabled={signingOut}>
                {kept > 0 ? 'Stay signed in' : 'Not now'}
              </Button>
              <Button type="button" variant="danger" fullWidth onClick={signOut} isLoading={signingOut}>
                {confirm}
              </Button>
            </div>
          }
        >
          <p className="text-body text-[var(--text-secondary)]">
            {kept > 0
              ? `${kept} ${kept === 1 ? "expense on this phone hasn't" : "expenses on this phone haven't"} been added. Signing out deletes ${kept === 1 ? 'it' : 'them'}.`
              : "You'll need to sign in again to get back to your trips."}
          </p>
        </Modal>
      )}
    </>
  )
}
