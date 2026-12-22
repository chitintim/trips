import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import { ProtectedRoute } from './components/ProtectedRoute'
import { AuthCallback } from './components/AuthCallback'
import { InstallPrompt } from './components/InstallPrompt'
import { NewVersionBanner } from './components/NewVersionBanner'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ToastProvider } from './components/ui'
import { authRoutes } from './features/auth/routes'
import { AnnouncementGate } from './features/announcements'
import { ClaimPage } from './features/expenses'
import { ConfirmPaymentPage } from './features/payments'
import { ReceiptClaimPage } from './features/receipts'
import { Dashboard } from './pages/Dashboard'
import { TripDetail } from './pages/TripDetail'
import { SharePage } from './pages/SharePage'

function App() {
  return (
    <ToastProvider>
      <Router basename={import.meta.env.BASE_URL.replace(/\/$/, '') || '/'}>
        <AuthCallback />
        <InstallPrompt />
        <NewVersionBanner />
        {/* Site-wide one-time announcement popup — app-shell level so it
            shows on the dashboard and trip pages alike (renders nothing
            when signed out or nothing is due). */}
        <AnnouncementGate />
        <ErrorBoundary label="the app">
          <Routes>
            {/* Public Routes (owned by the auth feature, see features/auth/routes.tsx) */}
            {authRoutes}

            {/* Public: the button in the "X paid you" email (token is the credential) */}
            <Route path="/confirm-payment" element={<ConfirmPaymentPage />} />

            {/* Public: the personal link in the "tell us what you had" receipt email (token is the credential) */}
            <Route path="/receipt" element={<ReceiptClaimPage />} />

            {/* Protected Routes */}
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <Dashboard />
                </ProtectedRoute>
              }
            />
            <Route path="/dashboard" element={<Navigate to="/" replace />} />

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
                  <TripDetail />
                </ProtectedRoute>
              }
            />

            {/* Catch all - redirect to home */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ErrorBoundary>
      </Router>
    </ToastProvider>
  )
}

export default App
