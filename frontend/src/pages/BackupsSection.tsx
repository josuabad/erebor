import { useActionState, useId, useRef, useState } from 'react'
import useSWR from 'swr'
import { useUser } from '../auth/AuthProvider'
import { OneDriveButton } from '../components/BackupNotices'
import { Field } from '../components/Field'
import { Alert, Skeleton, Spinner } from '../components/ui'
import { fetcher } from '../lib/api'
import { askBackup, isBusy, useBackupStatus } from '../lib/backups'
import { keys } from '../lib/data'
import { dateTime, num } from '../lib/format'
import { BACKUP_KIND_LABEL, type BackupCopy, type BackupRequest, type BackupStatus } from '../lib/types'

const SHOWN_COPIES = 10
const RESULT_SHOWN_MS = 60 * 60 * 1000

export function BackupsSection() {
  const user = useUser()
  const { data: status, error } = useBackupStatus()
  return (
    <section className="section" aria-labelledby="backups-title">
      <div className="section-header">
        <h2 className="section-title" id="backups-title">
          Copias de seguridad
        </h2>
        <p className="section-note">Se hacen solas tras cada cambio y cada mes</p>
      </div>
      <div className="stack">
        {status ? <StatusCard status={status} /> : error ? (
          <Alert>No se puede consultar el estado de las copias. Se volverá a intentar en unos segundos.</Alert>
        ) : (
          <Skeleton height={180} />
        )}
        {user.role === 'admin' && status ? <RestoreCard status={status} /> : null}
      </div>
    </section>
  )
}

function StatusCard({ status }: { status: BackupStatus }) {
  const [asking, setAsking] = useState(false)
  // Kept with the request that was the last one then: once there is another, the error is out of date.
  const [error, setError] = useState<{ text: string; after: string | null | undefined } | null>(null)
  const busy = isBusy(status)
  const { last, onedrive } = status

  const create = async () => {
    setAsking(true)
    setError(null)
    try {
      await askBackup('')
    } catch (err) {
      setError({ text: err instanceof Error ? err.message : 'No se pudo pedir la copia.', after: status.request?.id })
    } finally {
      setAsking(false)
    }
  }

  return (
    <div className="card card-pad form">
      <dl className="kv">
        <div>
          <dt>Última copia comprobada</dt>
          <dd>{last ? dateTime(last.date) : 'Todavía ninguna'}</dd>
        </div>
        {last ? (
          <div>
            <dt>Tipo</dt>
            <dd>{BACKUP_KIND_LABEL[last.kind]}</dd>
          </div>
        ) : null}
        {last && last.operations !== null ? (
          <div>
            <dt>Operaciones de toda la familia</dt>
            <dd>{num(last.operations)}</dd>
          </div>
        ) : null}
        <div>
          <dt>Cambios sin copiar</dt>
          <dd>{status.pending_since ? `Desde el ${dateTime(status.pending_since)}` : 'Ninguno'}</dd>
        </div>
      </dl>
      <p className="field-hint">
        Una copia contiene los datos de toda la familia. Se guarda en la carpeta <code>backups</code> del ordenador de EREBOR: por
        seguridad, no se puede descargar desde aquí.
      </p>
      {onedrive?.copy ? (
        <div className="hstack">
          <p className="field-hint">
            {!onedrive.pending_since
              ? `OneDrive está al día${onedrive.marked ? `: lo anotaste el ${dateTime(onedrive.marked)}` : ''}.`
              : `${onedrive.marked ? `Llevaste una copia a OneDrive el ${dateTime(onedrive.marked)}` : 'Aún no has anotado ninguna copia en OneDrive'}. Lleva `}
            {onedrive.pending_since ? (
              <span className="mono file-name" translate="no">
                {onedrive.copy}
              </span>
            ) : null}
          </p>
          {onedrive.pending_since ? <OneDriveButton name={onedrive.copy} disabled={busy} /> : null}
        </div>
      ) : null}
      <div aria-live="polite" className="stack">
        {error && error.after === status.request?.id ? <p className="field-error">{error.text}</p> : null}
        {busy ? <Progress request={status.request!} silent={status.service === 'silent'} /> : <Result request={status.request} />}
      </div>
      <div className="form-actions">
        <button type="button" className="btn btn-primary" onClick={create} disabled={asking || busy}>
          {asking || (busy && status.request?.action === 'copy') ? <Spinner /> : null}
          Crear Copia Ahora
        </button>
      </div>
    </div>
  )
}

const DOING = { copy: 'Copia', restore: 'Restauración', onedrive: 'OneDrive' }

function Progress({ request, silent }: { request: BackupRequest; silent: boolean }) {
  if (silent) return <Alert>El servicio de copias no responde. Si sigue así, comprueba que está en marcha.</Alert>
  return (
    <p className="hstack">
      <Spinner />
      {request.action ? `${DOING[request.action]}: ${request.message ?? 'en curso…'}` : 'En cola: empezará en unos segundos…'}
    </p>
  )
}

/** How the last request ended, for a while: it must still be there after logging in again. */
function Result({ request }: { request: BackupRequest | null }) {
  if (!request?.message || !request.action || !request.finished) return null
  // Something saved during a restore is only in PostgreSQL: that must not go unnoticed.
  const kept = request.message.includes('erebor_previa_')
  if (!kept && Date.now() - Date.parse(request.finished) > RESULT_SHOWN_MS) return null
  if (request.state === 'done') {
    return request.action === 'restore' ? (
      <Alert tone={kept ? undefined : 'info'}>
        {dateTime(request.finished)}: {request.message}
      </Alert>
    ) : null
  }
  return (
    <Alert>
      {DOING[request.action]} sin completar ({dateTime(request.finished)}): {request.message}
    </Alert>
  )
}

// ------------------------------------------------------------------ restore, only for administrators

function RestoreCard({ status }: { status: BackupStatus }) {
  const { data: copies, error } = useSWR<BackupCopy[], Error>(keys.backups, fetcher)
  const [all, setAll] = useState(false)
  const [chosen, setChosen] = useState<BackupCopy | null>(null)
  const [round, setRound] = useState(0) // A new form each time the dialog opens.
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const disabled = isBusy(status) || status.service !== 'ok'

  return (
    <div className="card card-pad form">
      <h3 className="section-title">Restaurar una copia</h3>
      <p className="muted">
        Sustituye los datos de todos por los de la copia. Si la tienes en OneDrive, ponla primero en la carpeta <code>backups</code>{' '}
        del ordenador de EREBOR, sin descomprimirla ni cambiarle el nombre: aparecerá aquí en unos segundos.
      </p>
      {copies ? (
        copies.length > 0 ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Copia</th>
                  <th scope="col">
                    <span className="sr-only">Acciones</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {(all ? copies : copies.slice(0, SHOWN_COPIES)).map((copy) => (
                  <tr key={copy.name}>
                    <td>
                      <strong className="num">{dateTime(copy.date)}</strong>
                      <span className="cell-sub">{describe(copy)}</span>
                    </td>
                    <td>
                      <div className="row-actions">
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          aria-label={`Restaurar la copia del ${dateTime(copy.date)}`}
                          disabled={disabled}
                          onClick={() => {
                            setChosen(copy)
                            setRound(round + 1)
                            dialog.current?.showModal()
                          }}
                        >
                          Restaurar…
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">Todavía no hay copias.</p>
        )
      ) : error ? (
        <Alert>No se puede consultar la lista de copias.</Alert>
      ) : (
        <Skeleton height={160} />
      )}
      {copies && copies.length > SHOWN_COPIES ? (
        <div className="form-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAll(!all)}>
            {all ? 'Ver Solo las Recientes' : `Ver las ${copies.length} Copias`}
          </button>
        </div>
      ) : null}
      <dialog ref={dialog} className="dialog" aria-labelledby={titleId}>
        {chosen ? <RestoreForm key={round} copy={chosen} titleId={titleId} close={() => dialog.current?.close()} /> : null}
      </dialog>
    </div>
  )
}

function describe({ kind, operations }: BackupCopy): string {
  const label = BACKUP_KIND_LABEL[kind]
  if (operations !== null) return `${label} · ${num(operations)} ${operations === 1 ? 'operación' : 'operaciones'}`
  return kind === 'antigua' ? label : `${label} · no se puede leer`
}

function RestoreForm({ copy, titleId, close }: { copy: BackupCopy; titleId: string; close: () => void }) {
  const user = useUser()
  const [error, submit, pending] = useActionState(async (_: string | null, form: FormData) => {
    try {
      await askBackup('/restore', { name: copy.name, password: String(form.get('restore_password') ?? '') })
      close()
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'No se pudo pedir la restauración.'
    }
  }, null)

  return (
    <form action={submit}>
      <div className="dialog-body">
        <h2 className="dialog-title" id={titleId}>
          ¿Restaurar la copia del {dateTime(copy.date)}?
        </h2>
        <Alert>
          Se sustituirán los datos de <strong>todos los usuarios</strong>, también sus cuentas y contraseñas. Lo registrado después
          de esa fecha dejará de estar en la app.
        </Alert>
        <p className="muted">
          Antes se guarda una copia de los datos actuales, por si quieres volver atrás. La app dejará de responder unos segundos.
        </p>
        <p className="field-hint mono file-name" translate="no">
          {copy.name}
        </p>
        <input type="text" name="username" defaultValue={user.username} autoComplete="username" hidden readOnly />
        <Field.Root error={error}>
          <Field.Label>Tu contraseña</Field.Label>
          <Field.Input name="restore_password" type="password" autoComplete="current-password" required />
          <Field.Hint>La que usas para entrar en EREBOR.</Field.Hint>
          <Field.Error />
        </Field.Root>
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn btn-secondary" onClick={close}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-danger" disabled={pending}>
          {pending ? <Spinner /> : null}
          {pending ? 'Comprobando…' : 'Restaurar'}
        </button>
      </div>
    </form>
  )
}
