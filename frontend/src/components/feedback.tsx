import {
  createContext,
  startTransition,
  use,
  useId,
  useRef,
  useState,
  ViewTransition,
  type ReactNode,
} from 'react'
import { IconCheck } from './icons'
import { Spinner } from './ui'

// ------------------------------------------------------------------ toasts

interface Toast {
  id: number
  message: string
}

const ToastContext = createContext<((message: string) => void) | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(1)

  const show = (message: string) => {
    const id = nextId.current++
    startTransition(() => setToasts((list) => [...list, { id, message }]))
    window.setTimeout(() => startTransition(() => setToasts((list) => list.filter((t) => t.id !== id))), 4000)
  }

  return (
    <ToastContext value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <ViewTransition key={toast.id} enter="pop-in" exit="pop-out" default="none">
            <div className="toast">
              <IconCheck />
              {toast.message}
            </div>
          </ViewTransition>
        ))}
      </div>
    </ToastContext>
  )
}

export function useToast() {
  const show = use(ToastContext)
  if (!show) throw new Error('useToast outside ToastProvider')
  return show
}

// ------------------------------------------------------------------ confirm dialog

/** Destructive actions always go through this modal (native <dialog>, focus-trapped by the browser). */
export function ConfirmButton({
  title,
  description,
  confirmLabel,
  onConfirm,
  children,
  className = 'btn btn-ghost btn-icon',
  ariaLabel,
}: {
  title: string
  description: ReactNode
  confirmLabel: string
  onConfirm: () => Promise<void>
  children: ReactNode
  className?: string
  ariaLabel?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const confirm = async () => {
    setBusy(true)
    setError(null)
    try {
      await onConfirm()
      ref.current?.close()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo completar la acción.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className={className}
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={() => {
          setError(null)
          ref.current?.showModal()
        }}
      >
        {children}
      </button>
      <dialog ref={ref} className="dialog" aria-labelledby={titleId}>
        <div className="dialog-body">
          <h2 className="dialog-title" id={titleId}>
            {title}
          </h2>
          <div className="muted">{description}</div>
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn btn-secondary" onClick={() => ref.current?.close()}>
            Cancelar
          </button>
          <button type="button" className="btn btn-danger" onClick={confirm} disabled={busy}>
            {busy ? <Spinner /> : null}
            {busy ? 'Eliminando…' : confirmLabel}
          </button>
        </div>
      </dialog>
    </>
  )
}
