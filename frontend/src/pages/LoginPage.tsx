import { useActionState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import { Field } from '../components/Field'
import { BrandMark } from '../components/icons'
import { Alert, Spinner } from '../components/ui'

const MOUNTAIN = (
  <svg className="mountain" viewBox="0 0 600 260" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs>
      <linearGradient id="vein" x1="0" x2="1">
        <stop offset="0" stopColor="#e5b95f" stopOpacity="0" />
        <stop offset="0.5" stopColor="#e5b95f" />
        <stop offset="1" stopColor="#e5b95f" stopOpacity="0" />
      </linearGradient>
    </defs>
    <path d="M0 260 120 150l60 40 130-170 90 110 60-50 140 180z" fill="#1c1a16" />
    <path d="M0 260 160 190l70 30 110-120 80 90 60-30 120 100z" fill="#24211c" />
    <path d="m250 120 40 30 30-20 40 40 30-10" fill="none" stroke="url(#vein)" strokeWidth="2.5" strokeLinecap="round" />
  </svg>
)

export function LoginPage() {
  const { login } = useAuth().actions
  const [error, submit, pending] = useActionState(async (_: string | null, form: FormData) => {
    try {
      await login(String(form.get('username') ?? ''), String(form.get('password') ?? ''))
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'No se pudo iniciar sesión.'
    }
  }, null)

  return (
    <div className="login">
      <section className="login-art">
        {MOUNTAIN}
        <span className="brand-name" translate="no">
          EREBOR
        </span>
        <p>El registro de tu tesoro: compras, ventas y dividendos, listos para la declaración de la renta.</p>
      </section>
      <main className="login-panel">
        <div className="login-card">
          <BrandMark className="brand-mark" />
          <h1>Bienvenido</h1>
          <p className="muted" style={{ marginBottom: 24 }}>
            Inicia sesión con el usuario que te ha dado el administrador.
          </p>
          <form action={submit} className="form">
            <Field.Root>
              <Field.Label>Usuario</Field.Label>
              <Field.Input name="username" autoComplete="username" spellCheck={false} autoCapitalize="none" required />
            </Field.Root>
            <Field.Root>
              <Field.Label>Contraseña</Field.Label>
              <Field.Input name="password" type="password" autoComplete="current-password" required />
            </Field.Root>
            {error ? <Alert tone="error">{error}</Alert> : null}
            <button type="submit" className="btn btn-primary btn-block" disabled={pending}>
              {pending ? <Spinner /> : null}
              {pending ? 'Entrando…' : 'Iniciar Sesión'}
            </button>
          </form>
        </div>
      </main>
    </div>
  )
}
