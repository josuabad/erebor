import type { ReactNode } from 'react'
import { useAuth, useUser } from '../auth/AuthProvider'
import { Link, useRouter } from '../lib/router'
import { BackupNotices } from './BackupNotices'
import {
  BrandMark,
  IconDashboard,
  IconHome,
  IconList,
  IconLogout,
  IconPlus,
  IconScale,
  IconSettings,
} from './icons'

const NAV = [
  { href: '/', label: 'Inicio', icon: <IconHome />, match: (p: string) => p === '/' },
  {
    href: '/cartera',
    label: 'Cartera',
    icon: <IconDashboard />,
    match: (p: string) => p.startsWith('/cartera') || p.startsWith('/activos'),
  },
  {
    href: '/operaciones',
    label: 'Operaciones',
    icon: <IconList />,
    match: (p: string) => p.startsWith('/operaciones') && !p.startsWith('/operaciones/nueva'),
  },
  { href: '/fiscal', label: 'Fiscalidad', icon: <IconScale />, match: (p: string) => p.startsWith('/fiscal') },
  { href: '/ajustes', label: 'Ajustes', icon: <IconSettings />, match: (p: string) => p.startsWith('/ajustes') },
]

function NavLink({ item, pathname }: { item: (typeof NAV)[number]; pathname: string }) {
  const active = item.match(pathname)
  return (
    <Link href={item.href} transition="nav-lateral" className="nav-link" aria-current={active ? 'page' : undefined}>
      {item.icon}
      <span>{item.label}</span>
    </Link>
  )
}

function Brand() {
  return (
    <Link href="/" transition="nav-lateral" className="brand" aria-label="EREBOR, ir al inicio">
      <BrandMark className="brand-mark" />
      <span className="brand-name" translate="no">
        EREBOR
      </span>
    </Link>
  )
}

export function Shell({ children }: { children: ReactNode }) {
  const { pathname } = useRouter().location
  const user = useUser()
  const { logout } = useAuth().actions
  const creating = pathname.startsWith('/operaciones/nueva')

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Saltar al contenido
      </a>

      <aside className="sidebar" aria-label="Navegación principal">
        <Brand />
        <Link href="/operaciones/nueva" transition="nav-forward" className="btn btn-primary sidebar-cta">
          <IconPlus />
          Nueva Operación
        </Link>
        <nav className="nav">
          {NAV.map((item) => (
            <NavLink key={item.href} item={item} pathname={pathname} />
          ))}
        </nav>
        <div className="sidebar-footer">
          <span className="avatar" aria-hidden="true">
            {user.display_name.slice(0, 1).toUpperCase()}
          </span>
          <div className="sidebar-user">
            <strong>{user.display_name}</strong>
            <span>{user.role === 'admin' ? 'Administrador' : 'Usuario'}</span>
          </div>
          <button type="button" className="btn btn-ghost btn-icon" onClick={logout} aria-label="Cerrar sesión" title="Cerrar sesión">
            <IconLogout />
          </button>
        </div>
      </aside>

      <header className="mobile-bar">
        <Brand />
        <button type="button" className="btn btn-ghost btn-sm" onClick={logout}>
          <IconLogout />
          Salir
        </button>
      </header>

      <main id="main" className="main" tabIndex={-1}>
        <BackupNotices />
        {children}
      </main>

      <nav className="tabbar" aria-label="Navegación principal">
        <NavLink item={NAV[0]!} pathname={pathname} />
        <NavLink item={NAV[1]!} pathname={pathname} />
        <NavLink item={NAV[2]!} pathname={pathname} />
        <Link
          href="/operaciones/nueva"
          transition="nav-forward"
          className="nav-link"
          aria-current={creating ? 'page' : undefined}
        >
          <IconPlus />
          <span>Nueva</span>
        </Link>
        <NavLink item={NAV[3]!} pathname={pathname} />
        <NavLink item={NAV[4]!} pathname={pathname} />
      </nav>
    </div>
  )
}
