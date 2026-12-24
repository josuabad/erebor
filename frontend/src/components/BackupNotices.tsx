import { useEffect, useRef, useState, type ReactNode } from 'react'
import { mutate } from 'swr'
import { useAuth } from '../auth/AuthProvider'
import { api } from '../lib/api'
import { askBackup, askedHere, isBusy, useBackupStatus } from '../lib/backups'
import { keys } from '../lib/data'
import { dateTime } from '../lib/format'
import { Link, useRouter } from '../lib/router'
import type { BackupRequest, BackupStatus, User } from '../lib/types'
import { useToast } from './feedback'
import { Alert, Spinner } from './ui'

/** Notices about the backups on every page, and what has to happen when a restore ends. */
export function BackupNotices() {
  const { data: status } = useBackupStatus()
  const { pathname } = useRouter().location
  useFinishedRequest(status)

  const notices: { key: string; content: ReactNode }[] = (status?.alerts ?? []).map((key) => ({
    key,
    content: <Notice alert={key} status={status!} />,
  }))
  const restoring = isBusy(status) && status?.request?.action === 'restore'

  return (
    <div className="notices" role="status">
      {restoring ? (
        <Alert tone="info">Se está restaurando una copia de seguridad. No registres nada hasta que termine.</Alert>
      ) : null}
      {notices.length > 0 ? (
        <Alert>
          <ul className="notice-list">
            {notices.map(({ key, content }) => (
              <li key={key}>{content}</li>
            ))}
          </ul>
          {pathname === '/ajustes' ? null : (
            <Link href="/ajustes" transition="nav-lateral">
              Ver copias de seguridad en Ajustes
            </Link>
          )}
        </Alert>
      ) : null}
    </div>
  )
}

function Notice({ alert, status }: { alert: BackupStatus['alerts'][number]; status: BackupStatus }) {
  switch (alert) {
    case 'silent':
      return <>El servicio de copias de seguridad no responde: los cambios nuevos no se están copiando.</>
    case 'failed':
      return <>La última copia de seguridad ha fallado. Se volverá a intentar en unos minutos.</>
    case 'pending':
      return <>Hay cambios sin copiar desde el {dateTime(status.pending_since!)}.</>
    case 'excel':
      return <>No se ha podido generar el Excel mensual. Se volverá a intentar en unos minutos.</>
    case 'onedrive':
      return (
        <>
          Hay cambios desde el {dateTime(status.onedrive!.pending_since!)} que no se han llevado a OneDrive.{' '}
          {status.onedrive?.copy ? (
            <>
              Copia allí{' '}
              <span className="mono file-name" translate="no">
                {status.onedrive.copy}
              </span>
              . <OneDriveButton name={status.onedrive.copy} disabled={isBusy(status)} />
            </>
          ) : null}
        </>
      )
  }
}

/** Records that copy `name` is already in OneDrive. */
export function OneDriveButton({ name, disabled }: { name: string; disabled: boolean }) {
  const [sending, setSending] = useState(false)
  const toast = useToast()
  const mark = async () => {
    setSending(true)
    try {
      await askBackup('/onedrive', { name })
    } catch (err) {
      toast(err instanceof Error ? err.message : 'No se pudo anotar.')
    } finally {
      setSending(false)
    }
  }
  return (
    <button type="button" className="btn btn-secondary btn-sm" onClick={mark} disabled={sending || disabled}>
      {sending ? <Spinner /> : null}
      Ya la he copiado
    </button>
  )
}

const DONE: Record<NonNullable<BackupRequest['action']>, string> = {
  copy: 'Copia de seguridad hecha y comprobada',
  restore: 'Datos restaurados',
  onedrive: 'Anotado: la copia ya está en OneDrive',
}

/** Runs once for each request that ends while the app is open, whoever made it. */
function useFinishedRequest(status: BackupStatus | undefined) {
  const { setUser } = useAuth().actions
  const toast = useToast()
  const seen = useRef<string | null | undefined>(undefined)
  const request = status?.request
  const busy = isBusy(status)

  useEffect(() => {
    if (!status || busy) {
      // Opened halfway: its end still has to be noticed.
      if (busy) seen.current ??= null
      return
    }
    const id = request?.id ?? null
    const before = seen.current
    seen.current = id
    if (before === undefined || before === id || !request?.action) return

    void mutate(keys.backups)
    if (request.state !== 'done') return
    if (id && askedHere.has(id)) toast(DONE[request.action])
    if (request.action === 'restore') {
      // Everything may be different, even this account: if it no longer exists, the 401 leads to the login page.
      api<User>('/api/auth/me')
        .then((user) => {
          setUser(user)
          return mutate((key) => typeof key === 'string' && key !== keys.backupStatus, undefined, { revalidate: true })
        })
        .catch(() => undefined)
    }
  }, [status, busy, request, setUser, toast])
}
