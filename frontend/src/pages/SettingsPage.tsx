import { Suspense, ViewTransition, useActionState, useId, useRef } from 'react'
import { mutate } from 'swr'
import { useAuth, useUser } from '../auth/AuthProvider'
import { ConfirmButton, useToast } from '../components/feedback'
import { Field } from '../components/Field'
import { IconTrash } from '../components/icons'
import { Alert, Page, PageHeader, Skeleton, Spinner } from '../components/ui'
import { api } from '../lib/api'
import { keys, useData } from '../lib/data'
import { date } from '../lib/format'
import { setTheme, useThemeChoice, type ThemeChoice } from '../lib/theme'
import type { User } from '../lib/types'
import { BackupsSection } from './BackupsSection'

export function SettingsPage() {
  const user = useUser()
  return (
    <Page>
      <PageHeader title="Ajustes" subtitle="Tu cuenta, la apariencia, las copias de seguridad y, si eres administrador, las cuentas de tu familia." />
      <div className="grid-2" style={{ alignItems: 'start' }}>
        <ProfileForm />
        <PasswordForm />
        <Appearance />
      </div>
      <BackupsSection />
      {user.role === 'admin' ? (
        <Suspense fallback={<Skeleton height={240} />}>
          <UsersAdmin />
        </Suspense>
      ) : null}
    </Page>
  )
}

function SubmitButton({ pending, label, busy }: { pending: boolean; label: string; busy: string }) {
  return (
    <button type="submit" className="btn btn-primary" disabled={pending}>
      {pending ? <Spinner /> : null}
      {pending ? busy : label}
    </button>
  )
}

const THEMES: { value: ThemeChoice; label: string }[] = [
  { value: 'auto', label: 'Automático' },
  { value: 'light', label: 'Claro' },
  { value: 'dark', label: 'Oscuro' },
]

function Appearance() {
  const choice = useThemeChoice()
  return (
    <section className="card card-pad form" style={{ gridColumn: '1 / -1' }} aria-labelledby="theme-title">
      <h2 className="section-title" id="theme-title">
        Apariencia
      </h2>
      <div>
        <div className="segmented" role="radiogroup" aria-labelledby="theme-title" aria-describedby="theme-hint">
          {THEMES.map(({ value, label }) => (
            <label key={value}>
              <input
                type="radio"
                name="theme"
                value={value}
                checked={choice === value}
                onChange={() => setTheme(value)}
                className="sr-only"
              />
              {label}
            </label>
          ))}
        </div>
      </div>
      <p className="field-hint" id="theme-hint">
        «Automático» sigue el modo de tu dispositivo. La elección se guarda solo en este navegador.
      </p>
    </section>
  )
}

function ProfileForm() {
  const user = useUser()
  const { setUser } = useAuth().actions
  const toast = useToast()
  const [error, submit, pending] = useActionState(async (_: string | null, form: FormData) => {
    try {
      const updated = await api<User>('/api/auth/me', {
        method: 'PATCH',
        body: { display_name: String(form.get('display_name') ?? '').trim() },
      })
      setUser(updated)
      toast('Nombre actualizado')
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'No se pudo guardar.'
    }
  }, null)

  return (
    <form action={submit} className="card card-pad form" aria-labelledby="profile-title">
      <h2 className="section-title" id="profile-title">
        Perfil
      </h2>
      <Field.Root>
        <Field.Label>Usuario</Field.Label>
        <Field.Input value={user.username} readOnly name="username" autoComplete="username" translate="no" />
        <Field.Hint>Es tu nombre para iniciar sesión; solo un administrador puede cambiarlo.</Field.Hint>
      </Field.Root>
      <Field.Root>
        <Field.Label>Nombre visible</Field.Label>
        <Field.Input name="display_name" defaultValue={user.display_name} required maxLength={80} autoComplete="name" />
      </Field.Root>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="form-actions">
        <SubmitButton pending={pending} label="Guardar Nombre" busy="Guardando…" />
      </div>
    </form>
  )
}

function PasswordForm() {
  const toast = useToast()
  const formRef = useRef<HTMLFormElement>(null)
  const [error, submit, pending] = useActionState(async (_: string | null, form: FormData) => {
    const next = String(form.get('new_password') ?? '')
    if (next.length < 10) return 'La nueva contraseña debe tener al menos 10 caracteres.'
    if (next !== String(form.get('confirm') ?? '')) return 'Las dos contraseñas nuevas no coinciden.'
    try {
      await api('/api/auth/me/password', {
        method: 'POST',
        body: { current_password: String(form.get('current_password') ?? ''), new_password: next },
      })
      toast('Contraseña cambiada')
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'No se pudo cambiar la contraseña.'
    }
  }, null)

  return (
    <form ref={formRef} action={submit} className="card card-pad form" aria-labelledby="pw-title">
      <h2 className="section-title" id="pw-title">
        Contraseña
      </h2>
      <Field.Root>
        <Field.Label>Contraseña actual</Field.Label>
        <Field.Input name="current_password" type="password" autoComplete="current-password" required />
      </Field.Root>
      <Field.Root>
        <Field.Label>Nueva contraseña</Field.Label>
        <Field.Input name="new_password" type="password" autoComplete="new-password" minLength={10} required />
        <Field.Hint>Mínimo 10 caracteres. Una frase de varias palabras es fácil de recordar y difícil de adivinar.</Field.Hint>
      </Field.Root>
      <Field.Root>
        <Field.Label>Repite la nueva contraseña</Field.Label>
        <Field.Input name="confirm" type="password" autoComplete="new-password" required />
      </Field.Root>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="form-actions">
        <SubmitButton pending={pending} label="Cambiar Contraseña" busy="Cambiando…" />
      </div>
    </form>
  )
}

// ------------------------------------------------------------------ admin

const refreshUsers = () => mutate(keys.users)

function UsersAdmin() {
  const users = useData<User[]>(keys.users)
  const me = useUser()
  return (
    <section className="section" aria-labelledby="users-title">
      <div className="section-header">
        <h2 className="section-title" id="users-title">
          Usuarios
        </h2>
        <p className="section-note">Cada usuario tiene su propia cartera, que solo ve él</p>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Usuario</th>
              <th scope="col">Rol</th>
              <th scope="col">Estado</th>
              <th scope="col">Último acceso</th>
              <th scope="col">
                <span className="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <ViewTransition key={u.id}>
                <UserRow user={u} isMe={u.id === me.id} />
              </ViewTransition>
            ))}
          </tbody>
        </table>
      </div>
      <CreateUserForm />
    </section>
  )
}

function UserRow({ user: u, isMe }: { user: User; isMe: boolean }) {
  const toast = useToast()
  const patch = async (body: Record<string, unknown>, message: string) => {
    await api(`/api/auth/users/${u.id}`, { method: 'PATCH', body })
    await refreshUsers()
    toast(message)
  }
  return (
    <tr>
      <td>
        <strong>{u.display_name}</strong>
        <span className="cell-sub" translate="no">
          {u.username}
          {isMe ? ' · tú' : ''}
        </span>
      </td>
      <td>{u.role === 'admin' ? 'Administrador' : 'Usuario'}</td>
      <td>{u.is_active ? 'Activo' : <span className="badge badge-warn">Desactivado</span>}</td>
      <td className="num muted">{u.last_login_at ? date(u.last_login_at.slice(0, 10)) : 'Nunca'}</td>
      <td>
        <div className="row-actions">
          {isMe ? null : (
            <>
              <ResetPasswordButton user={u} />
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => patch({ is_active: !u.is_active }, u.is_active ? 'Usuario desactivado' : 'Usuario activado')}
              >
                {u.is_active ? 'Desactivar' : 'Activar'}
              </button>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() =>
                  patch({ role: u.role === 'admin' ? 'user' : 'admin' }, `${u.username} ahora es ${u.role === 'admin' ? 'usuario' : 'administrador'}`)
                }
              >
                {u.role === 'admin' ? 'Quitar Admin' : 'Hacer Admin'}
              </button>
              <ConfirmButton
                ariaLabel={`Eliminar a ${u.username}`}
                title={`¿Eliminar a ${u.display_name}?`}
                description={
                  <p>
                    Se borrarán su cuenta y <strong>todas sus operaciones</strong>. No se puede deshacer. Si solo quieres
                    impedir el acceso, desactívalo.
                  </p>
                }
                confirmLabel="Eliminar Usuario"
                onConfirm={async () => {
                  await api(`/api/auth/users/${u.id}`, { method: 'DELETE' })
                  await refreshUsers()
                  toast('Usuario eliminado')
                }}
              >
                <IconTrash />
              </ConfirmButton>
            </>
          )}
        </div>
      </td>
    </tr>
  )
}

/** Admin sets a new password for someone who forgot theirs. */
function ResetPasswordButton({ user }: { user: User }) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const toast = useToast()
  const [state, submit, pending] = useActionState(
    async (prev: { error: string | null; round: number }, form: FormData) => {
      const password = String(form.get('reset_password') ?? '')
      if (password.length < 10) return { error: 'Mínimo 10 caracteres.', round: prev.round }
      try {
        await api(`/api/auth/users/${user.id}`, { method: 'PATCH', body: { password } })
        ref.current?.close()
        toast(`Contraseña de ${user.username} cambiada`)
        return { error: null, round: prev.round + 1 }
      } catch (err) {
        return { error: err instanceof Error ? err.message : 'No se pudo cambiar.', round: prev.round }
      }
    },
    { error: null, round: 0 },
  )
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => ref.current?.showModal()}>
        Cambiar Contraseña
      </button>
      <dialog ref={ref} className="dialog" aria-labelledby={titleId}>
        <form action={submit} key={state.round}>
          <div className="dialog-body">
            <h2 className="dialog-title" id={titleId}>
              Nueva contraseña para {user.display_name}
            </h2>
            <Field.Root error={state.error}>
              <Field.Label>Contraseña</Field.Label>
              <Field.Input name="reset_password" type="password" autoComplete="new-password" minLength={10} required />
              <Field.Hint>Mínimo 10 caracteres. Pídele que la cambie al entrar.</Field.Hint>
              <Field.Error />
            </Field.Root>
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn btn-secondary" onClick={() => ref.current?.close()}>
              Cancelar
            </button>
            <SubmitButton pending={pending} label="Guardar Contraseña" busy="Guardando…" />
          </div>
        </form>
      </dialog>
    </>
  )
}

function CreateUserForm() {
  const toast = useToast()
  const [state, submit, pending] = useActionState(
    async (_: { error: string | null; done: number }, form: FormData) => {
      try {
        const user = await api<User>('/api/auth/users', {
          method: 'POST',
          body: {
            username: String(form.get('new_username') ?? '').trim().toLowerCase(),
            display_name: String(form.get('new_display_name') ?? '').trim(),
            password: String(form.get('new_password_user') ?? ''),
            role: form.get('role') === 'admin' ? 'admin' : 'user',
          },
        })
        await refreshUsers()
        toast(`Usuario ${user.username} creado`)
        return { error: null, done: _.done + 1 }
      } catch (err) {
        return { error: err instanceof Error ? err.message : 'No se pudo crear el usuario.', done: _.done }
      }
    },
    { error: null, done: 0 },
  )

  return (
    <form action={submit} className="card card-pad form" style={{ marginTop: 14 }} key={state.done} aria-labelledby="new-user">
      <h3 className="section-title" id="new-user">
        Añadir usuario
      </h3>
      <div className="form-grid">
        <Field.Root>
          <Field.Label>Usuario</Field.Label>
          <Field.Input
            name="new_username"
            required
            pattern="[a-zA-Z0-9._\-]{3,32}"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            placeholder="maria…"
          />
          <Field.Hint>3 a 32 caracteres: letras, números, punto o guion.</Field.Hint>
        </Field.Root>
        <Field.Root>
          <Field.Label>Nombre visible</Field.Label>
          <Field.Input name="new_display_name" required maxLength={80} autoComplete="off" placeholder="María…" />
        </Field.Root>
        <Field.Root>
          <Field.Label>Contraseña inicial</Field.Label>
          <Field.Input name="new_password_user" type="password" required minLength={10} autoComplete="new-password" />
          <Field.Hint>Mínimo 10 caracteres. Pídele que la cambie en Ajustes.</Field.Hint>
        </Field.Root>
        <Field.Root>
          <Field.Label>Rol</Field.Label>
          <Field.Select name="role" defaultValue="user">
            <option value="user">Usuario</option>
            <option value="admin">Administrador</option>
          </Field.Select>
        </Field.Root>
      </div>
      {state.error ? <Alert tone="error">{state.error}</Alert> : null}
      <div className="form-actions">
        <SubmitButton pending={pending} label="Crear Usuario" busy="Creando…" />
      </div>
    </form>
  )
}
