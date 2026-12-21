import { Suspense, ViewTransition, useActionState } from 'react'
import { useToast } from '../components/feedback'
import { Field } from '../components/Field'
import { IconCoins, IconSell } from '../components/icons'
import { Alert, BackLink, KindBadge, PageSkeleton, Page, Reveal, Spinner } from '../components/ui'
import { api } from '../lib/api'
import { keys, refreshPortfolio, useData } from '../lib/data'
import { date, eur, num, parseDecimal, pct, signed, toInput, tradePrice, unitPrice } from '../lib/format'
import { Link } from '../lib/router'
import type { Instrument, InstrumentDetail, Trade } from '../lib/types'

export function InstrumentPage({ id }: { id: string }) {
  return (
    <Page>
      <BackLink href="/cartera">Cartera</BackLink>
      <Suspense fallback={<PageSkeleton />}>
        <Reveal>
          <InstrumentContent id={id} />
        </Reveal>
      </Suspense>
    </Page>
  )
}

type HistoryRow = { key: string; date: string; label: string; shares: string; amount: string; extra: string; href: string }

const orderText = (op: Trade) => (op.order_number ? ` · orden ${op.order_number}` : '')

function InstrumentContent({ id }: { id: string }) {
  const d = useData<InstrumentDetail>(keys.detail(id))
  const inst = d.instrument
  const holding = Number(d.shares) > 0
  const back = encodeURIComponent(`/activos/${inst.id}`)

  const history: HistoryRow[] = [
    ...d.buys.map((b) => ({
      key: `b${b.id}`,
      date: b.trade_date,
      label: 'Compra',
      shares: `+${num(b.shares)}`,
      amount: eur(b.total_eur),
      extra:
        (inst.kind === 'ETF'
          ? [tradePrice(b), b.market].filter(Boolean).join(' · ')
          : `${tradePrice(b)} · cambio ${toInput(b.fx_rate)}`) + orderText(b),
      href: `/operaciones/compras/${b.id}?volver=${back}`,
    })),
    ...d.sells.map((s) => ({
      key: `s${s.id}`,
      date: s.trade_date,
      label: 'Venta',
      shares: `−${num(s.shares)}`,
      amount: eur(s.total_eur),
      extra: `Ganancia ${signed(s.gain_eur ?? 0)}${orderText(s)}`,
      href: `/operaciones/ventas/${s.id}?volver=${back}`,
    })),
    ...d.dividends.map((v) => ({
      key: `d${v.id}`,
      date: v.pay_date,
      label: 'Dividendo',
      shares: num(v.shares),
      amount: eur(v.net_eur),
      extra: `Bruto ${eur(v.gross_eur)}`,
      href: `/operaciones/dividendos/${v.id}?volver=${back}`,
    })),
  ].toSorted((a, b) => b.date.localeCompare(a.date))

  return (
    <div className="stack">
      <header className="page-header">
        <div>
          <p className="eyebrow">
            {inst.kind === 'ETF' ? 'ETF' : 'Acción'} · {d.country_name}
          </p>
          <h1 className="page-title hstack" style={{ gap: 14 }}>
            <ViewTransition name={`ticker-${inst.id}`} share="text-morph" default="none">
              <span translate="no">{inst.ticker}</span>
            </ViewTransition>
            <KindBadge kind={inst.kind} />
          </h1>
          <p className="page-subtitle">
            {inst.name ?? 'Sin nombre'}
            {inst.isin ? (
              <>
                {' · '}
                <span className="mono" translate="no">
                  {inst.isin}
                </span>
              </>
            ) : null}
          </p>
        </div>
        <div className="hstack">
          {holding ? (
            <Link
              href={`/operaciones/nueva/venta?activo=${inst.id}&volver=${back}`}
              transition="nav-forward"
              className="btn btn-secondary"
            >
              <IconSell />
              Registrar Venta
            </Link>
          ) : null}
          <Link
            href={`/operaciones/nueva/dividendo?activo=${inst.id}&volver=${back}`}
            transition="nav-forward"
            className="btn btn-primary"
          >
            <IconCoins />
            Registrar Dividendo
          </Link>
        </div>
      </header>

      <div className="card card-pad">
        <dl className="kv">
          <div>
            <dt>Títulos</dt>
            <dd>{num(d.shares)}</dd>
          </div>
          <div>
            <dt>Invertido (coste FIFO)</dt>
            <dd>{eur(d.cost_eur)}</dd>
          </div>
          <div>
            <dt>Coste medio por título</dt>
            <dd>{eur(d.avg_cost_eur)}</dd>
          </div>
          <div>
            <dt>Precio medio de compra</dt>
            <dd>{unitPrice(inst.kind, d.avg_price)}</dd>
          </div>
          <div>
            <dt>Dividendos netos</dt>
            <dd>{eur(d.dividends_net_total)}</dd>
          </div>
          <div>
            <dt>Ganancias realizadas</dt>
            <dd className={Number(d.realized_eur) < 0 ? 'neg' : undefined}>{signed(d.realized_eur)}</dd>
          </div>
        </dl>
      </div>

      {Number(d.pending_deferred_loss_eur) > 0 ? (
        <Alert>
          Tienes <strong>{eur(d.pending_deferred_loss_eur)}</strong> de pérdidas diferidas por la regla de los dos meses. Se
          podrán compensar cuando vendas los títulos recomprados.
        </Alert>
      ) : null}

      <section className="section" aria-labelledby="lots-title">
        <div className="section-header">
          <h2 className="section-title" id="lots-title">
            Lotes vivos (FIFO)
          </h2>
          <p className="section-note">En una venta, Hacienda da salida primero al lote más antiguo</p>
        </div>
        {d.lots.length === 0 ? (
          <p className="muted">No mantienes títulos de este activo.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Comprado</th>
                  <th scope="col" className="r">Títulos</th>
                  <th scope="col" className="r">Precio</th>
                  <th scope="col" className="r">Coste por título</th>
                  <th scope="col" className="r">Coste del lote</th>
                </tr>
              </thead>
              <tbody>
                {d.lots.map((lot) => (
                  <tr key={lot.buy_id}>
                    <td className="num">
                      {date(lot.date)}
                      {Number(lot.deferred_loss_eur) > 0 ? (
                        <span className="cell-sub">Pérdida diferida {eur(lot.deferred_loss_eur)}</span>
                      ) : null}
                    </td>
                    <td className="r num">{num(lot.shares)}</td>
                    <td className="r num">{unitPrice(inst.kind, lot.price)}</td>
                    <td className="r num">{eur(lot.unit_cost_eur)}</td>
                    <td className="r num">{eur(lot.cost_eur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="section" aria-labelledby="hist-title">
        <div className="section-header">
          <h2 className="section-title" id="hist-title">
            Historial
          </h2>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Fecha</th>
                <th scope="col">Operación</th>
                <th scope="col" className="r">Títulos</th>
                <th scope="col" className="r">Importe</th>
                <th scope="col">Detalle</th>
                <th scope="col">
                  <span className="sr-only">Editar</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.key}>
                  <td className="num">{date(h.date)}</td>
                  <td>{h.label}</td>
                  <td className="r num">{h.shares}</td>
                  <td className="r num">{h.amount}</td>
                  <td className="muted">{h.extra}</td>
                  <td className="r">
                    <Link href={h.href} transition="nav-forward" className="btn btn-ghost btn-sm">
                      Editar
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <InstrumentSettings instrument={inst} />
    </div>
  )
}

/** Name, country and treaty rate: drive the double-taxation deduction. */
function InstrumentSettings({ instrument }: { instrument: Instrument }) {
  const toast = useToast()
  const [error, submit, pending] = useActionState(async (_: string | null, form: FormData) => {
    const rateRaw = parseDecimal(String(form.get('treaty_rate') ?? ''))
    if (rateRaw === null || Number(rateRaw) < 0 || Number(rateRaw) > 100) {
      return 'El tipo del convenio debe ser un porcentaje entre 0 y 100.'
    }
    try {
      await api(`/api/portfolio/instruments/${instrument.id}`, {
        method: 'PATCH',
        body: {
          name: String(form.get('name') ?? '').trim() || null,
          country: String(form.get('country') ?? '').trim().toUpperCase(),
          treaty_rate: (Number(rateRaw) / 100).toFixed(4),
        },
      })
      await refreshPortfolio()
      toast('Datos del activo guardados')
      return null
    } catch (err) {
      return err instanceof Error ? err.message : 'No se pudo guardar.'
    }
  }, null)

  return (
    <section className="section" aria-labelledby="inst-settings">
      <div className="section-header">
        <h2 className="section-title" id="inst-settings">
          Datos del activo
        </h2>
        <p className="section-note">El país y su convenio limitan la deducción por doble imposición</p>
      </div>
      <form action={submit} className="card card-pad form" key={`${instrument.country}-${instrument.treaty_rate}-${instrument.name}`}>
        <div className="form-grid">
          <Field.Root>
            <Field.Label>Nombre</Field.Label>
            <Field.Input name="name" defaultValue={instrument.name ?? ''} maxLength={120} placeholder="Microsoft Corp.…" />
          </Field.Root>
          <Field.Root>
            <Field.Label>País de origen</Field.Label>
            <Field.Input
              name="country"
              defaultValue={instrument.country}
              maxLength={2}
              pattern="[A-Za-z]{2}"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="US…"
            />
            <Field.Hint>Código de 2 letras: US, IE, DE…</Field.Hint>
          </Field.Root>
          <Field.Root>
            <Field.Label>Límite del convenio (%)</Field.Label>
            <Field.Decimal name="treaty_rate" defaultValue={toInput(Number(instrument.treaty_rate) * 100)} placeholder="15…" />
            <Field.Hint>Máximo deducible de la retención en origen. EE. UU.: 15 %. Actual: {pct(instrument.treaty_rate)}.</Field.Hint>
          </Field.Root>
        </div>
        {error ? <Alert tone="error">{error}</Alert> : null}
        <div className="form-actions">
          <button type="submit" className="btn btn-secondary" disabled={pending}>
            {pending ? <Spinner /> : null}
            {pending ? 'Guardando…' : 'Guardar Datos'}
          </button>
        </div>
      </form>
    </section>
  )
}
