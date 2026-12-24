import { createContext, startTransition, use, useEffect, useState, type ReactNode } from 'react'
import { mutate } from 'swr'
import { api } from '../lib/api'
import type { User } from '../lib/types'

type Status = 'checking' | 'anonymous' | 'authenticated'

interface AuthContextValue {
  state: { status: Status; user: User | null }
  actions: {
    login: (username: string, password: string) => Promise<void>
    logout: () => Promise<void>
    setUser: (user: User) => void
  }
}

const AuthContext = createContext<AuthContextValue | null>(null)

/** The only place that knows how the session is kept (an httpOnly cookie set by the auth service). */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthContextValue['state']>({ status: 'checking', user: null })

  useEffect(() => {
    let cancelled = false
    api<User>('/api/auth/me')
      .then((user) => !cancelled && setState({ status: 'authenticated', user }))
      .catch(() => !cancelled && setState({ status: 'anonymous', user: null }))
    const onUnauthorized = () => setState({ status: 'anonymous', user: null })
    window.addEventListener('erebor:unauthorized', onUnauthorized)
    return () => {
      cancelled = true
      window.removeEventListener('erebor:unauthorized', onUnauthorized)
    }
  }, [])

  const actions: AuthContextValue['actions'] = {
    async login(username, password) {
      const user = await api<User>('/api/auth/login', { method: 'POST', body: { username, password } })
      // After a session that ended on its own (or a restore), what was cached may belong to someone else.
      await mutate(() => true, undefined, { revalidate: false })
      startTransition(() => setState({ status: 'authenticated', user }))
    },
    async logout() {
      await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined)
      // Drop every cached response so the next person on this device sees nothing.
      await mutate(() => true, undefined, { revalidate: false })
      startTransition(() => setState({ status: 'anonymous', user: null }))
    },
    setUser(user) {
      setState({ status: 'authenticated', user })
    },
  }

  return <AuthContext value={{ state, actions }}>{children}</AuthContext>
}

export function useAuth(): AuthContextValue {
  const value = use(AuthContext)
  if (!value) throw new Error('useAuth outside AuthProvider')
  return value
}

/** For screens that only render once signed in. */
export function useUser(): User {
  const { user } = useAuth().state
  if (!user) throw new Error('useUser without a session')
  return user
}
