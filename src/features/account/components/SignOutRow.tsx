import { useState } from 'react'
import { Button, Card, Icon, Modal, Row, useToast } from '../../../components/ui'
import { signOutAndLeave } from '../../../lib/signOut'

/** Profile: the last line. On the admin screens it is a button in the header (`asButton`). Signing out asks once. */
export function SignOutRow({ asButton = false }: { asButton?: boolean }) {
  const { showToast } = useToast()
  const [open, setOpen] = useState(false)
  const [signingOut, setSigningOut] = useState(false)

  const signOut = async () => {
    setSigningOut(true)
    try {
      // Clears this device's saved traces of the person, signs out, and replaces the page with the login page.
      const { error } = await signOutAndLeave()
      if (error) throw error
    } catch {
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
            <div className="flex gap-3">
              <Button type="button" variant="secondary" fullWidth onClick={() => setOpen(false)} disabled={signingOut}>
                Not now
              </Button>
              <Button type="button" variant="danger" fullWidth onClick={signOut} isLoading={signingOut}>
                Sign out
              </Button>
            </div>
          }
        >
          <p className="text-body text-[var(--text-secondary)]">You'll need to sign in again to get back to your trips.</p>
        </Modal>
      )}
    </>
  )
}
