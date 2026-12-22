import React, { Suspense } from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import '@fontsource/barlow/400.css'
import '@fontsource/barlow/500.css'
import '@fontsource/barlow/600.css'
import '@fontsource/barlow/700.css'
import '@fontsource/barlow-condensed/600.css'
import '@fontsource/barlow-condensed/700.css'
import '@fontsource/noto-sans-sc/400.css'
import '@fontsource/noto-sans-sc/500.css'
import '@fontsource/noto-sans-sc/700.css'
import './styles/app.css'
import { ApiError } from './lib/api'
import { AuthProvider, useAuth } from './app/auth'
import { AppLayout } from './app/layout'
import { PageSpinner } from './components/ui'
import { ErrorBoundary } from './components/ErrorBoundary'
import { LoginPage } from './features/auth/LoginPage'
import { HomePage } from './features/home/HomePage'
import { ApplicationsPage } from './features/applications/ApplicationsPage'
import { ViewsPage } from './features/views/ViewsPage'
import { CalendarPage } from './features/calendar/CalendarPage'
import { NotificationsPage } from './features/notifications/NotificationsPage'
import { SnippetsPage } from './features/snippets/SnippetsPage'
import { SettingsPage } from './features/settings/SettingsPage'

const DetailPage = React.lazy(() =>
  import('./features/detail/DetailPage').then((m) => ({ default: m.DetailPage })),
)
const FilesPage = React.lazy(() =>
  import('./features/files/FilesPage').then((m) => ({ default: m.FilesPage })),
)
const AnalyticsPage = React.lazy(() =>
  import('./features/analytics/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage })),
)

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (error instanceof ApiError && [400, 401, 403, 404].includes(error.status)) return false
        return failureCount < 1
      },
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
  },
})

function AppRoutes() {
  const { user, loading } = useAuth()

  if (loading) return <PageSpinner label="正在恢复登录状态…" />
  if (!user) return <LoginPage />

  return (
    <BrowserRouter>
      <Suspense fallback={<PageSpinner />}>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/home" element={<Navigate to="/" replace />} />
            <Route path="/applications" element={<ApplicationsPage />} />
            <Route path="/applications/:id" element={<DetailPage />} />
            <Route path="/views" element={<ViewsPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/files" element={<FilesPage />} />
            <Route path="/notifications" element={<NotificationsPage />} />
            <Route path="/analytics" element={<AnalyticsPage />} />
            <Route path="/snippets" element={<SnippetsPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <ErrorBoundary>
        <AuthProvider>
          <AppRoutes />
        </AuthProvider>
      </ErrorBoundary>
    </QueryClientProvider>
  </React.StrictMode>,
)
