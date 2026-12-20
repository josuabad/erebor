import {
  addTransitionType,
  createContext,
  startTransition,
  use,
  useEffect,
  useState,
  type AnchorHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react'

/**
 * A tiny history router. Every navigation runs inside startTransition and tags its
 * direction with addTransitionType, so <ViewTransition> boundaries can animate it.
 */
export type NavType = 'nav-forward' | 'nav-back' | 'nav-lateral'

type Location = { pathname: string; search: URLSearchParams }
type NavigateOptions = { type?: NavType; replace?: boolean }
type RouterValue = { location: Location; navigate: (to: string, options?: NavigateOptions) => void }

const RouterContext = createContext<RouterValue | null>(null)

const read = (): Location => ({
  pathname: window.location.pathname.replace(/\/+$/, '') || '/',
  search: new URLSearchParams(window.location.search),
})

function navigate(to: string, { type, replace }: NavigateOptions = {}, set: (l: Location) => void) {
  const before = window.location.pathname
  startTransition(() => {
    if (type) addTransitionType(type)
    window.history[replace ? 'replaceState' : 'pushState'](null, '', to)
    set(read())
  })
  if (new URL(to, window.location.href).pathname !== before) window.scrollTo({ top: 0 })
}

export function RouterProvider({ children }: { children: ReactNode }) {
  const [location, setLocation] = useState(read)

  useEffect(() => {
    // Browser back/forward carries no direction: the page cross-fades instead of sliding.
    const onPop = () => startTransition(() => setLocation(read()))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const value: RouterValue = { location, navigate: (to, options) => navigate(to, options, setLocation) }
  return <RouterContext value={value}>{children}</RouterContext>
}

export function useRouter(): RouterValue {
  const value = use(RouterContext)
  if (!value) throw new Error('useRouter outside RouterProvider')
  return value
}

export function useSearchParam(name: string): string | null {
  return useRouter().location.search.get(name)
}

/** Builds "/path?a=1" keeping the current query, with overrides (null removes a key). */
export function withQuery(pathname: string, current: URLSearchParams, changes: Record<string, string | null>) {
  const next = new URLSearchParams(current)
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) next.delete(key)
    else next.set(key, value)
  }
  const qs = next.toString()
  return qs ? `${pathname}?${qs}` : pathname
}

export function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const p = pattern.split('/').filter(Boolean)
  const s = pathname.split('/').filter(Boolean)
  if (p.length !== s.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < p.length; i++) {
    const part = p[i]!
    const seg = s[i]!
    if (part.startsWith(':')) params[part.slice(1)] = decodeURIComponent(seg)
    else if (part !== seg) return null
  }
  return params
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string
  transition?: NavType
  replace?: boolean
}

/** A real <a>, so Ctrl/Cmd-click and middle-click still open new tabs. */
export function Link({ href, transition, replace, onClick, ...rest }: LinkProps) {
  const { navigate } = useRouter()
  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    onClick?.(event)
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      rest.target === '_blank'
    ) {
      return
    }
    event.preventDefault()
    navigate(href, { type: transition, replace })
  }
  return <a href={href} onClick={handleClick} {...rest} />
}
