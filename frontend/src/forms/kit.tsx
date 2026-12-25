import { startTransition, useActionState, useEffect, useRef, type ReactNode, type RefObject } from 'react'
import { useToast } from '../components/feedback'
import { Field } from '../components/Field'
import { Alert, Spinner } from '../components/ui'
import { api } from '../lib/api'
import { refreshPortfolio } from '../lib/data'
import { parseDecimal, round2 } from '../lib/format'
import { Link, useRouter } from '../lib/router'

export type Errors = Record<string, string>

/** Thrown by a form's `build` to flag fields before calling the API. */
export class FieldErrors extends Error {
  readonly errors: Errors

  constructor(errors: Errors) {
    super('Revisa los campos marcados.')
    this.errors = errors
  }
}

/** Collects required/decimal checks while building a payload. */
export class Reader {
  readonly errors: Errors = {}
  private readonly form: FormData

  constructor(form: FormData) {
    this.form = form
  }

  text(name: string): string {
    return String(this.form.get(name) ?? '').trim()
  }

  required(name: string, message = 'Este campo es obligatorio.'): string {
    const value = this.text(name)
    if (!value) this.errors[name] ??= message
    return value
  }

  /** Decimal string; `fallback` is used when the field was left empty. */
  decimal(name: string, { fallback, positive }: { fallback?: number | null; positive?: boolean } = {}): string {
    const raw = this.text(name)
    if (!raw) {
      if (fallback !== undefined && fallback !== null && Number.isFinite(fallback)) return fallback.toFixed(2)
      this.errors[name] ??= 'Este campo es obligatorio.'
      return '0'
    }
    const value = parseDecimal(raw)
    if (value === null) {
      this.errors[name] ??= 'Escribe un número, por ejemplo 1234,56.'
      return '0'
    }
    if (Number(value) < 0 || (positive && Number(value) === 0)) {
      this.errors[name] ??= positive ? 'Debe ser mayor que cero.' : 'No puede ser negativo.'
    }
    return value
  }

  fail(name: string, message: string) {
    this.errors[name] ??= message
  }

  done() {
    if (Object.keys(this.errors).length > 0) throw new FieldErrors(this.errors)
  }
}

type State = { error: string | null; fields: Errors }

/**
 * Submits a form: builds the payload (client checks), calls the API, refreshes the cache,
 * then goes back with a "nav-back" transition. On field errors, focuses the first one.
 */
export function useOperationForm({
  method,
  path,
  build,
  success,
  backTo,
}: {
  method: 'POST' | 'PUT'
  path: string
  build: (r: Reader) => unknown
  success: string
  backTo: string
}) {
  const formRef = useRef<HTMLFormElement>(null)
  const toast = useToast()
  const { navigate } = useRouter()

  const [state, action, pending] = useActionState<State, FormData>(async (_prev, form) => {
    try {
      const reader = new Reader(form)
      const body = build(reader)
      reader.done()
      await api(path, { method, body })
      await refreshPortfolio()
      toast(success)
      navigate(backTo, { type: 'nav-back' })
      return { error: null, fields: {} }
    } catch (err) {
      if (err instanceof FieldErrors) {
        const first = Object.keys(err.errors)[0]
        queueMicrotask(() => {
          const el = first ? formRef.current?.elements.namedItem(first) : null
          if (el instanceof HTMLElement) el.focus()
        })
        return { error: err.message, fields: err.errors }
      }
      return { error: err instanceof Error ? err.message : 'No se pudo guardar.', fields: {} }
    }
  }, { error: null, fields: {} })

  return { formRef, state, action, pending }
}

export function FormShell({
  formRef,
  action,
  pending,
  error,
  submitLabel,
  backTo,
  children,
}: {
  formRef: RefObject<HTMLFormElement | null>
  action: (form: FormData) => void
  pending: boolean
  error: string | null
  submitLabel: string
  backTo: string
  children: ReactNode
}) {
  // Warn before closing or reloading the tab with unsaved input (in-app links are explicit).
  const dirty = useRef(false)
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty.current) event.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [])

  return (
    <form
      ref={formRef}
      // Not `action={…}`: React would reset the form afterwards, so a rejected submit would lose
      // what was typed and silently put the date back to today.
      onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        dirty.current = false
        startTransition(() => action(form))
      }}
      onInput={() => {
        dirty.current = true
      }}
      className="card card-pad form"
      noValidate
      autoComplete="off"
    >
      {children}
      {error ? <Alert tone="error">{error}</Alert> : null}
      <div className="form-actions">
        <Link href={backTo} transition="nav-back" className="btn btn-secondary">
          Cancelar
        </Link>
        <button type="submit" className="btn btn-primary" disabled={pending}>
          {pending ? <Spinner /> : null}
          {pending ? 'Guardando…' : submitLabel}
        </button>
      </div>
    </form>
  )
}

/** Required on purchases (pass `error`), optional on sales. */
export function OrderNumberField({
  initial,
  required,
  error,
}: {
  initial?: string | null
  required?: boolean
  error?: string
}) {
  return (
    <Field.Root error={error}>
      <Field.Label optional={required ? undefined : 'opcional'}>Número de orden</Field.Label>
      <Field.Input
        name="order_number"
        defaultValue={initial ?? ''}
        maxLength={64}
        spellCheck={false}
        className="input mono"
        placeholder="0123456789…"
        translate="no"
      />
      <Field.Hint>El que da tu bróker, para localizar la operación en su extracto.</Field.Hint>
      <Field.Error />
    </Field.Root>
  )
}

/** Where to go after saving: an explicit ?volver=/path, else the operations list tab. */
export function useBackTo(tab: 'compras' | 'ventas' | 'dividendos'): string {
  const back = useRouter().location.search.get('volver')
  if (back && back.startsWith('/') && !back.startsWith('//')) return back
  return tab === 'compras' ? '/operaciones' : `/operaciones?tipo=${tab}`
}

export const n = (raw: string) => {
  const v = parseDecimal(raw)
  return v === null ? null : Number(v)
}

/** shares × price × fx, rounded to cents; null until the three are numbers. */
export const tradeAmount = (shares: number | null, price: number | null, fx: number | null) =>
  shares !== null && price !== null && fx !== null ? round2(shares * price * fx) : null
