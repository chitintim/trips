import { Navigate } from 'react-router-dom'

/** PUBLIC: "reply from the email" (/reply#t=<token>). P17 builds it; until then the address goes to the app. */
export function EmailReplyPage() {
  return <Navigate to="/" replace />
}
