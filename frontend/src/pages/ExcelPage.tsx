import { useRef, useState, useTransition, type ChangeEvent } from 'react'
import { useToast } from '../components/feedback'
import { IconDownload } from '../components/icons'
import { Alert, Page, PageHeader, Spinner } from '../components/ui'
import { api } from '../lib/api'
import { refreshPortfolio } from '../lib/data'
import { useRouter } from '../lib/router'
import type { ImportCounts, ImportReport } from '../lib/types'

const MAX_BYTES = 5 * 1024 * 1024
const SHOWN_ERRORS = 20

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

const describe = (c: ImportCounts) =>
  [
    c.buys ? plural(c.buys, 'compra', 'compras') : null,
    c.sells ? plural(c.sells, 'venta', 'ventas') : null,
    c.dividends ? plural(c.dividends, 'dividendo', 'dividendos') : null,
  ]
    .filter(Boolean)
    .join(', ')

const count = (c: ImportCounts) => c.buys + c.sells + c.dividends

/** /operaciones/excel */
export function ExcelPage() {
  return (
    <Page>
      <PageHeader
        back={{ href: '/operaciones', label: 'Operaciones' }}
        title="Exportar e importar"
        subtitle="Lleva tus operaciones a Excel o tráelas de vuelta."
      />
      <div className="grid-2 grid-2-even" style={{ alignItems: 'start' }}>
        <ExportCard />
        <ImportCard />
      </div>
    </Page>
  )
}

function ExportCard() {
  return (
    <section className="card card-pad form" aria-labelledby="export-title">
      <h2 className="section-title" id="export-title">
        Exportar
      </h2>
      <p className="muted">
        Descarga un Excel con todas tus compras, ventas y dividendos, cada tipo en su hoja. Si aún no has registrado nada, te
        servirá de plantilla para rellenar e importar.
      </p>
      <div className="form-actions">
        <a href="/api/portfolio/export" download className="btn btn-secondary">
          <IconDownload />
          Descargar Excel
        </a>
      </div>
    </section>
  )
}

type Preview = { file: File; report: ImportReport }

/** Two steps: the server first checks the file without saving; the user then confirms. */
function ImportCard() {
  const toast = useToast()
  const { navigate } = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const send = (file: File, dryRun: boolean) =>
    api<ImportReport>(`/api/portfolio/import${dryRun ? '?dry_run=true' : ''}`, { method: 'POST', body: file })

  const check = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // Lets the same file be chosen again after fixing it.
    event.target.value = ''
    if (!file) return
    setPreview(null)
    setError(null)
    if (file.size > MAX_BYTES) {
      setError('El archivo es demasiado grande (máximo 5 MB).')
      return
    }
    startTransition(async () => {
      try {
        const report = await send(file, true)
        startTransition(() => setPreview({ file, report }))
      } catch (err) {
        startTransition(() => setError(err instanceof Error ? err.message : 'No se pudo leer el archivo.'))
      }
    })
  }

  const confirm = ({ file }: Preview) =>
    startTransition(async () => {
      try {
        const report = await send(file, false)
        await refreshPortfolio()
        const added = count(report.added)
        toast(added ? `${plural(added, 'operación importada', 'operaciones importadas')}` : 'Números de orden completados')
        navigate('/operaciones', { type: 'nav-back' })
      } catch (err) {
        startTransition(() => {
          setPreview(null)
          setError(err instanceof Error ? err.message : 'No se pudo importar.')
        })
      }
    })

  return (
    <section className="card card-pad form" aria-labelledby="import-title">
      <h2 className="section-title" id="import-title">
        Importar
      </h2>
      <p className="muted">
        Usa el mismo formato que al exportar (.xlsx). Importar solo añade: no cambia ni borra lo que ya tienes, y las operaciones
        que ya estén registradas se saltan. Antes de guardar verás un resumen.
      </p>
      <input
        ref={inputRef}
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={check}
        hidden
        aria-label="Archivo de Excel"
      />
      <div aria-live="polite" className="stack">
        {error ? <Alert tone="error">{error}</Alert> : null}
        {preview ? <PreviewResult {...preview} /> : null}
      </div>
      <div className="form-actions">
        <button
          type="button"
          className={preview && canImport(preview.report) ? 'btn btn-secondary' : 'btn btn-primary'}
          onClick={() => inputRef.current?.click()}
          disabled={pending}
        >
          {pending && !preview ? <Spinner /> : null}
          {pending && !preview ? 'Comprobando…' : preview || error ? 'Elegir Otro Archivo' : 'Elegir Archivo'}
        </button>
        {preview && canImport(preview.report) ? (
          <button type="button" className="btn btn-primary" onClick={() => confirm(preview)} disabled={pending}>
            {pending ? <Spinner /> : null}
            {pending ? 'Importando…' : 'Importar'}
          </button>
        ) : null}
      </div>
    </section>
  )
}

const canImport = (r: ImportReport) => r.errors.length === 0 && (count(r.added) > 0 || r.order_numbers_filled > 0)

function PreviewResult({ file, report }: Preview) {
  if (report.errors.length > 0) {
    return (
      <Alert tone="error">
        <strong translate="no">{file.name}</strong>: no se importará nada hasta que corrijas{' '}
        {plural(report.errors.length, 'error', 'errores')}.
        <ul className="error-list">
          {report.errors.slice(0, SHOWN_ERRORS).map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
        {report.errors.length > SHOWN_ERRORS ? `Y ${report.errors.length - SHOWN_ERRORS} más.` : null}
      </Alert>
    )
  }
  const skipped = count(report.skipped)
  return (
    <Alert tone="info">
      <strong translate="no">{file.name}</strong>
      <ul className="error-list">
        <li>{count(report.added) ? `Se van a añadir: ${describe(report.added)}.` : 'No hay operaciones nuevas que añadir.'}</li>
        {skipped ? <li>Ya registradas, se saltan: {describe(report.skipped)}.</li> : null}
        {report.order_numbers_filled ? (
          <li>
            Se completará el número de orden de{' '}
            {plural(report.order_numbers_filled, 'operación ya registrada', 'operaciones ya registradas')}.
          </li>
        ) : null}
      </ul>
    </Alert>
  )
}
