import { Suspense, ViewTransition } from 'react'
import { ConfirmButton, useToast } from '../components/feedback'
import { IconBuy, IconCoins, IconEdit, IconPlus, IconSell, IconSheet, IconTrash } from '../components/icons'
import { Empty, KindBadge, Page, PageHeader, PageSkeleton, Reveal, Ticker } from '../components/ui'
import { api } from '../lib/api'
import { keys, prefetch, refreshPortfolio, useData } from '../lib/data'
import { date, eur, num, rate, resultTone, signed, signedPct, tradePrice } from '../lib/format'
import { Link, useRouter, withQuery } from '../lib/router'
import type { Buy, Dividend, Sell } from '../lib/types'

export type OpTab = 'compras' | 'ventas' | 'dividendos'
const TABS: { id: OpTab; label: string }[] = [
  { id: 'compras', label: 'Compras' },
  { id: 'ventas', label: 'Ventas' },
  { id: 'dividendos', label: 'Dividendos' },
]

const asTab = (value: string | null): OpTab =>
  value === 'ventas' || value === 'dividendos' ? value : 'compras'

export function OperationsPage() {
  const { location, navigate } = useRouter()
  const tab = asTab(location.search.get('tipo'))
  const year = location.search.get('anio')

  return (
    <Page>
      <PageHeader
        title="Operaciones"
        subtitle="Todo lo que has registrado. Edita o elimina cualquier operación: EREBOR recalcula el FIFO al instante."
        actions={
          <>
            <Link href="/operaciones/excel" transition="nav-forward" className="btn btn-secondary">
              <IconSheet />
              Exportar o Importar
            </Link>
            <Link href="/operaciones/nueva" transition="nav-forward" className="btn btn-primary">
              <IconPlus />
              Nueva Operación
            </Link>
          </>
        }
      />
      <div className="toolbar">
        <nav className="segmented" aria-label="Tipo de operación">
          {TABS.map((t) => (
            <Link
              key={t.id}
              href={withQuery('/operaciones', location.search, { tipo: t.id === 'compras' ? null : t.id })}
              replace
              aria-current={t.id === tab ? 'page' : undefined}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <Suspense fallback={null}>
          <YearSelect
            value={year}
            onChange={(value) => navigate(withQuery('/operaciones', location.search, { anio: value }), { replace: true })}
          />
        </Suspense>
      </div>
      <Suspense fallback={<PageSkeleton />}>
        <Reveal>
          {tab === 'compras' ? <BuysTable year={year} /> : null}
          {tab === 'ventas' ? <SellsTable year={year} /> : null}
          {tab === 'dividendos' ? <DividendsTable year={year} /> : null}
        </Reveal>
      </Suspense>
    </Page>
  )
}

function YearSelect({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const { years } = useData<{ years: number[] }>(keys.taxYears)
  return (
    <label className="hstack" style={{ gap: 8 }}>
      <span className="muted" style={{ fontSize: 14 }}>
        Año
      </span>
      <select
        className="select"
        style={{ width: 'auto', minWidth: 140 }}
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
        name="anio"
      >
        <option value="">Todos</option>
        {years.map((y) => (
          <option key={y} value={y}>
            {y}
          </option>
        ))}
      </select>
    </label>
  )
}

function RowActions({ editHref, onDelete, what }: { editHref: string; onDelete: () => Promise<void>; what: string }) {
  return (
    <div className="row-actions">
      <Link href={editHref} transition="nav-forward" className="btn btn-ghost btn-icon" aria-label={`Editar ${what}`} title="Editar">
        <IconEdit />
      </Link>
      <ConfirmButton
        ariaLabel={`Eliminar ${what}`}
        title="¿Eliminar esta operación?"
        description={<p>Vas a eliminar {what}. Los cálculos de posición y fiscalidad se rehacen sin ella. No se puede deshacer.</p>}
        confirmLabel="Eliminar"
        onConfirm={onDelete}
      >
        <IconTrash />
      </ConfirmButton>
    </div>
  )
}

function useDelete(path: string, message: string) {
  const toast = useToast()
  return async () => {
    await api(path, { method: 'DELETE' })
    await refreshPortfolio()
    toast(message)
  }
}

function EmptyOps({ kind, year }: { kind: OpTab; year: string | null }) {
  const variant = kind === 'compras' ? 'compra-accion' : kind === 'ventas' ? 'venta' : 'dividendo'
  const icon = kind === 'compras' ? <IconBuy /> : kind === 'ventas' ? <IconSell /> : <IconCoins />
  return (
    <div className="card">
      <Empty icon={icon} title={`No hay ${kind}${year ? ` en ${year}` : ''}`}>
        <p>Cuando registres {kind === 'compras' ? 'una compra' : kind === 'ventas' ? 'una venta' : 'un dividendo'}, aparecerá aquí.</p>
        <Link href={`/operaciones/nueva/${variant}`} transition="nav-forward" className="btn btn-secondary">
          <IconPlus />
          Registrar {kind === 'compras' ? 'Compra' : kind === 'ventas' ? 'Venta' : 'Dividendo'}
        </Link>
      </Empty>
    </div>
  )
}

function OrderNumber({ value }: { value: string | null }) {
  if (!value) return null
  return (
    <span className="cell-sub">
      Orden{' '}
      <span className="mono" translate="no">
        {value}
      </span>
    </span>
  )
}

// ------------------------------------------------------------------ buys

function BuysTable({ year }: { year: string | null }) {
  const buys = useData<Buy[]>(keys.buys(year))
  if (buys.length === 0) return <EmptyOps kind="compras" year={year} />
  const total = buys.reduce((s, b) => s + Number(b.total_eur), 0)
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Fecha</th>
            <th scope="col">Activo</th>
            <th scope="col" className="r">Títulos</th>
            <th scope="col" className="r">Precio</th>
            <th scope="col" className="r">USD-EUR</th>
            <th scope="col" className="r">Importe</th>
            <th scope="col" className="r">Comisiones</th>
            <th scope="col" className="r">Total</th>
            <th scope="col">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {buys.map((b) => (
            <ViewTransition key={b.id}>
              <BuyRow buy={b} />
            </ViewTransition>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={7}>
              {buys.length} {buys.length === 1 ? 'compra' : 'compras'}
            </td>
            <td className="r num">{eur(total)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function BuyRow({ buy }: { buy: Buy }) {
  const remove = useDelete(`/api/portfolio/buys/${buy.id}`, 'Compra eliminada')
  return (
    <tr>
      <td className="num">
        {date(buy.trade_date)}
        <OrderNumber value={buy.order_number} />
      </td>
      <td>
        <div className="hstack" style={{ gap: 8, flexWrap: 'nowrap' }}>
          <Ticker
            instrument={buy.instrument}
            href={`/activos/${buy.instrument.id}`}
            showName={false}
            onIntent={() => prefetch(keys.detail(buy.instrument.id))}
          />
          <KindBadge kind={buy.instrument.kind} />
        </div>
        {buy.instrument.isin ? <span className="cell-sub mono">{buy.instrument.isin}</span> : null}
        {buy.market ? <span className="cell-sub">{buy.market}</span> : null}
      </td>
      <td className="r num">{num(buy.shares)}</td>
      <td className="r num">{tradePrice(buy)}</td>
      <td className="r num">{buy.instrument.kind === 'ETF' ? '—' : rate(buy.fx_rate)}</td>
      <td className="r num">{eur(buy.amount_eur)}</td>
      <td className="r num muted">{eur(buy.fees_eur)}</td>
      <td className="r num">
        <strong>{eur(buy.total_eur)}</strong>
      </td>
      <td>
        <RowActions
          editHref={`/operaciones/compras/${buy.id}`}
          onDelete={remove}
          what={`la compra de ${num(buy.shares)} ${buy.instrument.ticker} del ${date(buy.trade_date)}`}
        />
      </td>
    </tr>
  )
}

// ------------------------------------------------------------------ sells

function SellsTable({ year }: { year: string | null }) {
  const sells = useData<Sell[]>(keys.sells(year))
  if (sells.length === 0) return <EmptyOps kind="ventas" year={year} />
  const computable = sells.reduce((s, x) => s + Number(x.computable_eur ?? 0), 0)
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Fecha</th>
            <th scope="col">Activo</th>
            <th scope="col" className="r">Títulos</th>
            <th scope="col" className="r">Precio</th>
            <th scope="col" className="r">Comisión</th>
            <th scope="col" className="r">Neto recibido</th>
            <th scope="col" className="r">Coste FIFO</th>
            <th scope="col" className="r">Ganancia</th>
            <th scope="col">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {sells.map((s) => (
            <ViewTransition key={s.id}>
              <SellRow sell={s} />
            </ViewTransition>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={7}>
              {sells.length} {sells.length === 1 ? 'venta' : 'ventas'} · resultado computable
            </td>
            <td className={`r num ${resultTone(computable) ?? ''}`}>{signed(computable)}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function SellRow({ sell }: { sell: Sell }) {
  const remove = useDelete(`/api/portfolio/sells/${sell.id}`, 'Venta eliminada')
  const gain = Number(sell.gain_eur ?? 0)
  const cost = Number(sell.cost_eur ?? 0)
  const deferred = sell.computable_eur !== null && sell.gain_eur !== null && sell.computable_eur !== sell.gain_eur
  return (
    <tr>
      <td className="num">
        {date(sell.trade_date)}
        <OrderNumber value={sell.order_number} />
      </td>
      <td>
        <Ticker instrument={sell.instrument} href={`/activos/${sell.instrument.id}`} showName={false} />
      </td>
      <td className="r num">{num(sell.shares)}</td>
      <td className="r num">{tradePrice(sell)}</td>
      <td className="r num muted">{eur(sell.fees_eur)}</td>
      <td className="r num">{eur(sell.total_eur)}</td>
      <td className="r num">{eur(sell.cost_eur)}</td>
      <td className={`r num ${resultTone(gain) ?? ''}`}>
        {signed(gain)}
        {cost > 0 ? <span className="gain-pct">{signedPct(gain / cost)}</span> : null}
        {deferred ? (
          <span className="cell-sub">Computable {signed(sell.computable_eur ?? 0)}</span>
        ) : null}
      </td>
      <td>
        <RowActions
          editHref={`/operaciones/ventas/${sell.id}`}
          onDelete={remove}
          what={`la venta de ${num(sell.shares)} ${sell.instrument.ticker} del ${date(sell.trade_date)}`}
        />
      </td>
    </tr>
  )
}

// ------------------------------------------------------------------ dividends

function DividendsTable({ year }: { year: string | null }) {
  const dividends = useData<Dividend[]>(keys.dividends(year))
  if (dividends.length === 0) return <EmptyOps kind="dividendos" year={year} />
  const sum = (k: keyof Dividend) => dividends.reduce((s, d) => s + Number(d[k]), 0)
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">Fecha</th>
            <th scope="col">Activo</th>
            <th scope="col" className="r">Títulos</th>
            <th scope="col" className="r">Bruto</th>
            <th scope="col" className="r">Ret. origen</th>
            <th scope="col" className="r">Ret. España</th>
            <th scope="col" className="r">Neto</th>
            <th scope="col">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {dividends.map((d) => (
            <ViewTransition key={d.id}>
              <DividendRow dividend={d} />
            </ViewTransition>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={3}>
              {dividends.length} {dividends.length === 1 ? 'cobro' : 'cobros'}
            </td>
            <td className="r num">{eur(sum('gross_eur'))}</td>
            <td className="r num">{eur(sum('withholding_origin_eur'))}</td>
            <td className="r num">{eur(sum('withholding_dest_eur'))}</td>
            <td className="r num">{eur(sum('net_eur'))}</td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  )
}

function DividendRow({ dividend: d }: { dividend: Dividend }) {
  const remove = useDelete(`/api/portfolio/dividends/${d.id}`, 'Dividendo eliminado')
  return (
    <tr>
      <td className="num">{date(d.pay_date)}</td>
      <td>
        <Ticker instrument={d.instrument} href={`/activos/${d.instrument.id}`} showName={false} />
      </td>
      <td className="r num">{num(d.shares)}</td>
      <td className="r num">{eur(d.gross_eur)}</td>
      <td className="r num muted">{eur(d.withholding_origin_eur)}</td>
      <td className="r num muted">{eur(d.withholding_dest_eur)}</td>
      <td className="r num">
        <strong>{eur(d.net_eur)}</strong>
      </td>
      <td>
        <RowActions
          editHref={`/operaciones/dividendos/${d.id}`}
          onDelete={remove}
          what={`el dividendo de ${d.instrument.ticker} del ${date(d.pay_date)}`}
        />
      </td>
    </tr>
  )
}
