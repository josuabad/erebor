import useSWR, { mutate, preload } from 'swr'
import { fetcher } from './api'
import type { Kind } from './types'

/** Suspense-backed read: the nearest <Suspense> shows its fallback until data arrives. */
export function useData<T>(key: string): T {
  const { data } = useSWR<T>(key, fetcher, { suspense: true })
  return data as T
}

/** Non-suspending read for optional hints (e.g. holdings while filling a form). */
export function useOptionalData<T>(key: string | null): T | undefined {
  return useSWR<T>(key, fetcher, { keepPreviousData: true }).data
}

/** Warm the cache on hover/focus so the next page renders without a fallback. */
export const prefetch = (key: string) => {
  void preload(key, fetcher)
}

/** Every write can change positions, FIFO results and reports: refresh all portfolio data. */
export const refreshPortfolio = () =>
  mutate((key) => typeof key === 'string' && key.startsWith('/api/portfolio'), undefined, { revalidate: true })

export const keys = {
  summary: '/api/portfolio/summary',
  /** Same metrics for part of the portfolio. Without filters it is the same key as `summary`. */
  filteredSummary: (kind: Kind | null, ids: number[]) => {
    const query = new URLSearchParams(kind ? { kind } : undefined)
    for (const id of ids) query.append('instrument', String(id))
    return query.size ? `/api/portfolio/summary?${query}` : '/api/portfolio/summary'
  },
  instruments: '/api/portfolio/instruments',
  buys: (year: string | null) => `/api/portfolio/buys${year ? `?year=${year}` : ''}`,
  sells: (year: string | null) => `/api/portfolio/sells${year ? `?year=${year}` : ''}`,
  dividends: (year: string | null) => `/api/portfolio/dividends${year ? `?year=${year}` : ''}`,
  buy: (id: string) => `/api/portfolio/buys/${id}`,
  sell: (id: string) => `/api/portfolio/sells/${id}`,
  dividend: (id: string) => `/api/portfolio/dividends/${id}`,
  detail: (id: number | string) => `/api/portfolio/instruments/${id}/detail`,
  holdings: (on: string) => `/api/portfolio/holdings?on=${on}`,
  taxYears: '/api/portfolio/tax',
  tax: (year: string | number) => `/api/portfolio/tax/${year}`,
  users: '/api/auth/users',
  backups: '/api/auth/backups',
  backupStatus: '/api/auth/backups/status',
}
