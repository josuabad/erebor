import { SWRConfig } from 'swr'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import { ToastProvider } from './components/feedback'
import { Shell } from './components/Shell'
import { fetcher } from './lib/api'
import { matchPath, RouterProvider, useRouter } from './lib/router'
import { ExcelPage } from './pages/ExcelPage'
import { HomePage } from './pages/HomePage'
import { InstrumentPage } from './pages/InstrumentPage'
import { LoginPage } from './pages/LoginPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { EditOperationPage, NewOperationChooser, NewOperationPage } from './pages/OperationFormPage'
import { OperationsPage } from './pages/OperationsPage'
import { PortfolioPage } from './pages/PortfolioPage'
import { SettingsPage } from './pages/SettingsPage'
import { TaxPage } from './pages/TaxPage'

/** Each route renders under its own key, so leaving a page unmounts it and its <ViewTransition> exits. */
function Routes() {
  const { pathname } = useRouter().location
  let m: Record<string, string> | null

  if (pathname === '/') return <HomePage key="home" />
  if (pathname === '/cartera') return <PortfolioPage key="portfolio" />
  if ((m = matchPath('/activos/:id', pathname))) return <InstrumentPage key={`a${m.id}`} id={m.id!} />
  if (pathname === '/operaciones') return <OperationsPage key="ops" />
  if (pathname === '/operaciones/excel') return <ExcelPage key="excel" />
  if (pathname === '/operaciones/nueva') return <NewOperationChooser key="new" />
  if ((m = matchPath('/operaciones/nueva/:variant', pathname)))
    return <NewOperationPage key={`new-${m.variant}`} variant={m.variant!} />
  if ((m = matchPath('/operaciones/:tab/:id', pathname)))
    return <EditOperationPage key={`edit-${m.tab}-${m.id}`} tab={m.tab!} id={m.id!} />
  if (pathname === '/fiscal') return <TaxPage key="tax" />
  if (pathname === '/ajustes') return <SettingsPage key="settings" />
  return <NotFoundPage key="404" />
}

function Gate() {
  const { status } = useAuth().state
  if (status === 'checking') return <div className="login-panel" style={{ minHeight: '100dvh' }} aria-busy="true" />
  if (status === 'anonymous') return <LoginPage />
  return (
    <ToastProvider>
      <Shell>
        <Routes />
      </Shell>
    </ToastProvider>
  )
}

export function App() {
  return (
    <SWRConfig value={{ fetcher, revalidateOnFocus: true, dedupingInterval: 4000, shouldRetryOnError: false }}>
      <RouterProvider>
        <AuthProvider>
          <Gate />
        </AuthProvider>
      </RouterProvider>
    </SWRConfig>
  )
}
