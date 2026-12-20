import { ViewTransition, type ReactNode } from 'react'
import { IconAlert, IconInfo } from './icons'
import { Link, type NavType } from '../lib/router'
import type { Instrument, Kind } from '../lib/types'
import { KIND_LABEL } from '../lib/types'

/** Page wrapper: slides on hierarchical navigation, fades on lateral, still otherwise. */
export function Page({ children }: { children: ReactNode }) {
  return (
    <ViewTransition
      enter={{ 'nav-forward': 'nav-forward', 'nav-back': 'nav-back', 'nav-lateral': 'fade-in', default: 'none' }}
      exit={{ 'nav-forward': 'nav-forward', 'nav-back': 'nav-back', 'nav-lateral': 'fade-out', default: 'none' }}
      default="none"
    >
      <div className="page">{children}</div>
    </ViewTransition>
  )
}

/** Data reveal: wraps content that rendered after a Suspense fallback. */
export function Reveal({ children }: { children: ReactNode }) {
  return (
    <ViewTransition enter="slide-up" default="none">
      {children}
    </ViewTransition>
  )
}

export function FallbackOut({ children }: { children: ReactNode }) {
  return <ViewTransition exit="slide-down">{children}</ViewTransition>
}

export function PageHeader({
  eyebrow,
  title,
  subtitle,
  back,
  actions,
}: {
  eyebrow?: string
  title: ReactNode
  subtitle?: ReactNode
  back?: { href: string; label: string }
  actions?: ReactNode
}) {
  return (
    <header className="page-header">
      <div>
        {back ? (
          <BackLink href={back.href}>{back.label}</BackLink>
        ) : null}
        {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
        <h1 className="page-title">{title}</h1>
        {subtitle ? <p className="page-subtitle">{subtitle}</p> : null}
      </div>
      {actions ? <div className="hstack">{actions}</div> : null}
    </header>
  )
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} transition="nav-back" className="back-link">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path d="M19 12H5M12 19l-7-7 7-7" />
      </svg>
      {children}
    </Link>
  )
}

export function KindBadge({ kind }: { kind: Kind }) {
  return <span className={kind === 'ETF' ? 'badge badge-etf' : 'badge badge-stock'}>{KIND_LABEL[kind]}</span>
}

/** Ticker chip; with `href` it links to the instrument (and morphs into its page header). */
export function Ticker({
  instrument,
  href,
  showName = true,
  shared = false,
  onIntent,
}: {
  instrument: Instrument
  href?: string
  showName?: boolean
  shared?: boolean
  onIntent?: () => void
}) {
  const symbol = <span className="ticker-symbol" translate="no">{instrument.ticker}</span>
  const content = (
    <>
      {shared ? (
        <ViewTransition name={`ticker-${instrument.id}`} share="text-morph" default="none">
          {symbol}
        </ViewTransition>
      ) : (
        symbol
      )}
      {showName && instrument.name ? <span className="ticker-name">{instrument.name}</span> : null}
    </>
  )
  if (!href) return <span className="ticker">{content}</span>
  return (
    <Link
      href={href}
      transition="nav-forward"
      className="ticker"
      onPointerEnter={onIntent}
      onFocus={onIntent}
      aria-label={`Ver ${instrument.ticker}${instrument.name ? `, ${instrument.name}` : ''}`}
    >
      {content}
    </Link>
  )
}

export function Alert({ tone = 'warn', children }: { tone?: 'warn' | 'error' | 'info'; children: ReactNode }) {
  const cls = tone === 'error' ? 'alert alert-error' : tone === 'info' ? 'alert alert-info' : 'alert'
  return (
    <div className={cls} role={tone === 'error' ? 'alert' : undefined}>
      {tone === 'info' ? <IconInfo /> : <IconAlert />}
      <div>{children}</div>
    </div>
  )
}

export function Empty({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <h2 className="section-title">{title}</h2>
      {children}
    </div>
  )
}

export function Skeleton({ height, width = '100%' }: { height: number; width?: number | string }) {
  return <div className="skeleton" style={{ height, width }} aria-hidden="true" />
}

export function PageSkeleton() {
  return (
    <FallbackOut>
      <div className="stack" aria-busy="true" aria-label="Cargando…">
        <div className="grid-stats">
          <Skeleton height={112} />
          <Skeleton height={112} />
          <Skeleton height={112} />
          <Skeleton height={112} />
        </div>
        <Skeleton height={280} />
        <Skeleton height={220} />
      </div>
    </FallbackOut>
  )
}

export function Spinner() {
  return <span className="spinner" aria-hidden="true" />
}

export type { NavType }
