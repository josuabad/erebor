import useSWR, { mutate } from 'swr'
import { api, ApiError, fetcher } from './api'
import { keys } from './data'
import type { BackupStatus } from './types'

/** A copy or a restore is queued or under way. */
export const isBusy = (status: BackupStatus | undefined) =>
  status?.request?.state === 'queued' || status?.request?.state === 'running'

/**
 * The copy that administrators are asked to take to OneDrive. It does not change while they do it: if a newer one
 * replaced it on the screen, "Ya la he copiado" would record a file that is not there.
 */
let asked = { term: '', copy: undefined as string | undefined }

async function fetchStatus(path: string): Promise<BackupStatus> {
  const status = await fetcher<BackupStatus>(path)
  if (!status.onedrive) return status
  const term = `${status.onedrive.marked}|${status.onedrive.pending_since}`
  if (asked.term !== term || !asked.copy) asked = { term, copy: status.last?.name }
  return { ...status, onedrive: { ...status.onedrive, copy: asked.copy } }
}

/**
 * State of the backups. It never suspends or throws: these notices must not break a page. After an error it
 * keeps the last answer and tries again, because the services restart during a restore.
 */
export function useBackupStatus() {
  return useSWR<BackupStatus, Error>(keys.backupStatus, fetchStatus, {
    dedupingInterval: 1000,
    refreshInterval: (latest) => (isBusy(latest) ? 1500 : 60_000),
    shouldRetryOnError: true,
    onErrorRetry: (error, _key, _config, revalidate, { retryCount }) => {
      if (error instanceof ApiError && error.status === 401) return
      window.setTimeout(() => void revalidate({ retryCount }), 3000)
    },
  })
}

/** Requests made from this tab: only here is their result announced. */
export const askedHere = new Set<string>()

export async function askBackup(path: '' | '/restore' | '/onedrive', body?: unknown) {
  const { id } = await api<{ id: string }>(`${keys.backups}${path}`, { method: 'POST', body })
  askedHere.add(id)
  await mutate(keys.backupStatus)
}
