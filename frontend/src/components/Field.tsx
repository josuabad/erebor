import {
  createContext,
  use,
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'

/**
 * Compound form field: <Field.Root> shares ids so label, control, hint and error stay wired
 * (htmlFor, aria-describedby, aria-invalid) without prop drilling.
 */
interface FieldContextValue {
  id: string
  hintId: string
  errorId: string
  error?: string | null
}

const FieldContext = createContext<FieldContextValue | null>(null)

function useField(): FieldContextValue {
  const value = use(FieldContext)
  if (!value) throw new Error('Field.* outside Field.Root')
  return value
}

function Root({ error, children }: { error?: string | null; children: ReactNode }) {
  const id = useId()
  return (
    <FieldContext value={{ id, hintId: `${id}-hint`, errorId: `${id}-error`, error }}>
      <div className="field">{children}</div>
    </FieldContext>
  )
}

function Label({ children, optional }: { children: ReactNode; optional?: string }) {
  const { id } = useField()
  return (
    <label className="field-label" htmlFor={id}>
      {children}
      {optional ? <span className="tag">{optional}</span> : null}
    </label>
  )
}

function describedBy(ctx: FieldContextValue) {
  return [ctx.hintId, ctx.error ? ctx.errorId : null].filter(Boolean).join(' ')
}

function Input({ className = 'input', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  const ctx = useField()
  return (
    <input
      id={ctx.id}
      className={className}
      aria-invalid={ctx.error ? true : undefined}
      aria-describedby={describedBy(ctx)}
      {...props}
    />
  )
}

/** Decimal input: text with a decimal keyboard, so both "1.234,56" and "1234.56" are accepted. */
function Decimal(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'inputMode'>) {
  return <Input type="text" inputMode="decimal" autoComplete="off" spellCheck={false} className="input input-num" {...props} />
}

function Select({ children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  const ctx = useField()
  return (
    <select
      id={ctx.id}
      className="select"
      aria-invalid={ctx.error ? true : undefined}
      aria-describedby={describedBy(ctx)}
      {...props}
    >
      {children}
    </select>
  )
}

function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ctx = useField()
  return <textarea id={ctx.id} className="textarea" aria-describedby={describedBy(ctx)} {...props} />
}

function Hint({ children }: { children: ReactNode }) {
  const { hintId } = useField()
  return (
    <p className="field-hint" id={hintId}>
      {children}
    </p>
  )
}

function ErrorMessage() {
  const { error, errorId } = useField()
  if (!error) return null
  return (
    <p className="field-error" id={errorId}>
      {error}
    </p>
  )
}

export const Field = { Root, Label, Input, Decimal, Select, Textarea, Hint, Error: ErrorMessage }
