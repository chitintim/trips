import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../../hooks/useAuth'
import { Banner } from '../../components/ui'
import { clearSignedOutNotice, readSignedOutNotice } from './signOutNotice'

const WORDS = { here: "You're signed out on this phone.", ended: 'Your sign-in has ended.' } as const

/** On the sign-in page: what happened, when the person was signed out without the server's say or the server's say came late. */
export function SignedOutNotice() {
  const { pathname } = useLocation()
  const { user } = useAuth()
  const notice = pathname === '/login' && !user ? readSignedOutNotice() : null
  // Signing in again: not to be said a second time.
  useEffect(() => {
    if (user) clearSignedOutNotice()
  }, [user])
  if (!notice) return null
  return (
    <div className="mx-auto px-4 pt-4 md:max-w-[44rem]">
      <Banner tone="warn" role="status">{WORDS[notice]}</Banner>
    </div>
  )
}
