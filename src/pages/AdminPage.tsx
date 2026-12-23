import { Navigate } from 'react-router-dom'

/** The site admin's console at /admin (P2 moves it here from the dashboard). Until then the dashboard still holds it. */
export function AdminPage() {
  return <Navigate to="/" replace />
}
