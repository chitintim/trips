import { Suspense } from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { SignedOutNotice } from './lib/auth/SignedOutNotice'
import { ProtectedRoute } from './components/ProtectedRoute'
import { AuthCallback } from './components/AuthCallback'
import { NewVersionBanner } from './components/NewVersionBanner'
import { ErrorBoundary } from './components/ErrorBoundary'
import { Skeleton, ToastProvider } from './components/ui'
import { authRoutes } from './features/auth/routes'
import { AnnouncementGate } from './features/announcements'
import { SavedCopyGate } from './lib/offline/SavedCopyGate'
import { lazyWithRetry } from './lib/lazyWithRetry'
import { TripRoute } from './pages/TripRoute'

// Each screen is its own chunk, fetched when its route is first opened. The trip page (plan, money, people, organiser
// console, assistant) is by far the biggest piece, and the sign-in, claim and payment pages never need it.
const ClaimPage = lazyWithRetry(() => import('./features/expenses/claims/ClaimPage').then((m) => ({ default: m.ClaimPage })))
const ConfirmPaymentPage = lazyWithRetry(() => import('./features/payments').then((m) => ({ default: m.ConfirmPaymentPage })))
const ReceiptClaimPage = lazyWithRetry(() => import('./features/receipts').then((m) => ({ default: m.ReceiptClaimPage })))
const UnsubscribePage = lazyWithRetry(() => import('./features/unsubscribe/UnsubscribePage').then((m) => ({ default: m.UnsubscribePage })))
const Dashboard = lazyWithRetry(() => import('./pages/Dashboard').then((m) => ({ default: m.Dashboard })))
const TripDetail = lazyWithRetry(() => import('./pages/TripDetail').then((m) => ({ default: m.TripDetail })))
const EmailReplyPage = lazyWithRetry(() => import('./features/email-reply/EmailReplyPage').then((m) => ({ default: m.EmailReplyPage })))
const AdminPage = lazyWithRetry(() => import('./pages/AdminPage').then((m) => ({ default: m.AdminPage })))
const SharePage = lazyWithRetry(() => import('./pages/SharePage').then((m) => ({ default: m.SharePage })))

function RouteFallback() {
  return (
    <div className="mx-auto max-w-2xl p-4">
      <Skeleton variant="list" lines={4} />
    </div>
  )
}

/** The whole-app boundary, cleared on navigation: after a screen failed to load, Back leads somewhere again. */
function RouteBoundary({ children }: { children: React.ReactNode }) {
  return (
    <ErrorBoundary label="the app" resetKey={useLocation().pathname}>
      {children}
    </ErrorBoundary>
  )
}

function App() {
  return (
    <ToastProvider>
      <Router basename={import.meta.env.BASE_URL.replace(/\/$/, '') || '/'}>
        <AuthCallback />
        <NewVersionBanner />
        <SignedOutNotice />
        {/* Site-wide one-time announcement popup — app-shell level so it
            shows on the dashboard and trip pages alike (renders nothing
            when signed out or nothing is due). */}
        <AnnouncementGate />
        <RouteBoundary>
          <Suspense fallback={<RouteFallback />}>
          <Routes>
            {/* Public Routes (owned by the auth feature, see features/auth/routes.tsx) */}
            {authRoutes}

            {/* Public: the button in the "X paid you" email (token is the credential) */}
            <Route path="/confirm-payment" element={<ConfirmPaymentPage />} />

            {/* Public: the personal link in the "tell us what you had" receipt email (token is the credential) */}
            <Route path="/receipt" element={<ReceiptClaimPage />} />

            {/* Public: "stop these emails" in reminder emails (token is the credential; opening it changes nothing) */}
            <Route path="/unsubscribe" element={<UnsubscribePage />} />

            {/* Public: "reply from the email" (token is the credential) */}
            <Route path="/reply" element={<EmailReplyPage />} />

            {/* Protected Routes */}
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <SavedCopyGate page="list">
                    <Dashboard />
                  </SavedCopyGate>
                </ProtectedRoute>
              }
            />
            <Route path="/dashboard" element={<Navigate to="/" replace />} />

            {/* The site admin's console. Before /:tripId, which would take "admin" for a trip. */}
            <Route
              path="/admin"
              element={
                <ProtectedRoute>
                  <AdminPage />
                </ProtectedRoute>
              }
            />

            {/* Claim Items Route (owned by the expenses feature) */}
            <Route
              path="/claim/:code"
              element={
                <ProtectedRoute>
                  <ClaimPage />
                </ProtectedRoute>
              }
            />

            {/* Share target landing (UX_REDESIGN.md Part 3 "Ambient AI" #1) */}
            <Route
              path="/share"
              element={
                <ProtectedRoute>
                  <SharePage />
                </ProtectedRoute>
              }
            />

            {/* Trip Detail Route: /:tripId is Today, /:tripId/plan|money|people the other spaces (one route, so
                switching space keeps the screen mounted; an unknown space lands on Today). */}
            <Route
              path="/:tripId/:space?"
              element={
                <ProtectedRoute>
                  <TripRoute>
                    <SavedCopyGate page="trip">
                      <TripDetail />
                    </SavedCopyGate>
                  </TripRoute>
                </ProtectedRoute>
              }
            />

            {/* Catch all - redirect to home */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </Suspense>
        </RouteBoundary>
      </Router>
    </ToastProvider>
  )
}

export default App
