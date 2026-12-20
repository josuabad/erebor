import { Suspense } from 'react'
import { useUser } from '../auth/AuthProvider'
import { AllocationBars, DividendsChart, KindSplit } from '../components/charts'
import { IconMountain, IconPlus } from '../components/icons'
import { Empty, KindBadge, Page, PageHeader, PageSkeleton, Reveal, Ticker } from '../components/ui'
import { keys, prefetch, useData } from '../lib/data'
import { eur, num, pct, signed, usd } from '../lib/format'
import { Link, useRouter, withQuery } from '../lib/router'
import type { Summary } from '../lib/types'

export function DashboardPage() {
  const user = useUser()
  return (
    <Page>
      <PageHeader
        eyebrow={`Hola, ${user.display_name}`}
        title="Tu cartera"
        subtitle="Valores a precio de adquisición (lo que pagaste, con comisiones), que es el que cuenta para Hacienda."
        actions={
          <Link href="/operaciones/nueva" transition="nav-forward" className="btn btn-primary">
            <IconPlus />
            Nueva Operación
          </Link>
        }
      />
      <Suspense fallback={<PageSkeleton />}>
        <Reveal>
          <DashboardContent />
        </Reveal>
      </Suspense>
    </Page>
  )
}

function DashboardContent() {
  const summary = useData<Summary>(keys.summary)
  const { location } = useRouter()
  const thisYear = new Date().getFullYear()

  if (summary.totals.instruments === 0) {
    return (
      <div className="card">
        <Empty icon={<IconMountain />} title="Tu montaña aún está vacía">
          <p>Registra tu primera compra de acciones o ETFs y EREBOR empezará a calcular tu posición, tus dividendos y tu fiscalidad.</p>
          <Link href="/operaciones/nueva" transition="nav-forward" className="btn btn-primary">
            <IconPlus />
            Registrar Primera Compra
          </Link>
        </Empty>
      </div>
    )
  }

  const divYears = [...new Set(summary.dividends_by_month.map((m) => Number(m.month.slice(0, 4))))]
  if (!divYears.includes(thisYear)) divYears.push(thisYear)
  divYears.sort((a, b) => b - a)
  const requested = Number(location.search.get('anio'))
  const year = divYears.includes(requested) ? requested : thisYear
  const yearDividends = summary.dividends_by_month.filter((m) => m.month.startsWith(`${year}-`))
  const yearNet = yearDividends.reduce((s, m) => s + Number(m.net), 0)
  const realizedThisYear = summary.realized_by_year.find((r) => r.year === thisYear)?.computable_eur ?? '0'

  return (
    <div className="stack">
      <div className="grid-stats">
        <div className="card stat stat-hero">
          <span className="stat-label">Capital invertido</span>
          <span className="stat-value">{eur(summary.totals.invested_eur)}</span>
          <span className="stat-foot">
            {summary.totals.positions} {summary.totals.positions === 1 ? 'posición abierta' : 'posiciones abiertas'}
          </span>
        </div>
        <div className="card stat">
          <span className="stat-label">Dividendos netos · 12 meses</span>
          <span className="stat-value">{eur(summary.totals.dividends_net_12m)}</span>
          <span className="stat-foot">
            Rentabilidad s/ coste{' '}
            <span className="num">
              {pct(Number(summary.totals.invested_eur) ? Number(summary.totals.dividends_net_12m) / Number(summary.totals.invested_eur) : 0)}
            </span>
          </span>
        </div>
        <div className="card stat">
          <span className="stat-label">Plusvalías realizadas · {thisYear}</span>
          <span className={`stat-value ${Number(realizedThisYear) < 0 ? 'neg' : ''}`}>{signed(realizedThisYear)}</span>
          <span className="stat-foot">
            Histórico <span className="num">{signed(summary.totals.realized_total)}</span>
          </span>
        </div>
        <div className="card stat">
          <span className="stat-label">Dividendos netos · histórico</span>
          <span className="stat-value">{eur(summary.totals.dividends_net_total)}</span>
          <span className="stat-foot">
            Bruto <span className="num">{eur(summary.totals.dividends_gross_total)}</span>
          </span>
        </div>
      </div>

      <div className="grid-2">
        <section className="card card-pad" aria-labelledby="div-title">
          <div className="section-header">
            <div>
              <h2 className="section-title" id="div-title">
                Dividendos de {year}
              </h2>
              <p className="section-note">
                Neto cobrado <span className="num">{eur(yearNet)}</span>
              </p>
            </div>
            {divYears.length > 1 ? (
              <nav className="segmented" aria-label="Año de los dividendos">
                {divYears.slice(0, 4).map((y) => (
                  <Link
                    key={y}
                    href={withQuery('/', location.search, { anio: y === thisYear ? null : String(y) })}
                    replace
                    aria-current={y === year ? 'page' : undefined}
                  >
                    {y}
                  </Link>
                ))}
              </nav>
            ) : null}
          </div>
          <DividendsChart year={year} months={yearDividends} />
        </section>

        <section className="card card-pad" aria-labelledby="alloc-title">
          <div className="section-header">
            <h2 className="section-title" id="alloc-title">
              Distribución
            </h2>
            <p className="section-note">Peso sobre el capital invertido</p>
          </div>
          <KindSplit stock={Number(summary.invested_by_kind.STOCK)} etf={Number(summary.invested_by_kind.ETF)} />
          <AllocationBars positions={summary.positions} />
        </section>
      </div>

      <section className="section" aria-labelledby="pos-title">
        <div className="section-header">
          <h2 className="section-title" id="pos-title">
            Posiciones
          </h2>
          <p className="section-note">Títulos que mantienes hoy, con su coste FIFO</p>
        </div>
        {summary.positions.length === 0 ? (
          <div className="card">
            <Empty icon={<IconMountain />} title="Sin posiciones abiertas">
              <p>Has vendido todo lo que tenías. Tus ventas y dividendos siguen en Operaciones y Fiscalidad.</p>
            </Empty>
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Activo</th>
                  <th scope="col">Tipo</th>
                  <th scope="col" className="r">Títulos</th>
                  <th scope="col" className="r">Precio medio</th>
                  <th scope="col" className="r">Coste medio</th>
                  <th scope="col" className="r">Invertido</th>
                  <th scope="col" className="r">Peso</th>
                  <th scope="col" className="r">Div. netos 12m</th>
                </tr>
              </thead>
              <tbody>
                {summary.positions.map((p) => (
                  <tr key={p.instrument.id}>
                    <td>
                      <Ticker
                        instrument={p.instrument}
                        href={`/activos/${p.instrument.id}`}
                        shared
                        onIntent={() => prefetch(keys.detail(p.instrument.id))}
                      />
                    </td>
                    <td>
                      <KindBadge kind={p.instrument.kind} />
                    </td>
                    <td className="r num">{num(p.shares)}</td>
                    <td className="r num">{usd(p.avg_price)}</td>
                    <td className="r num">{eur(p.avg_cost_eur)}</td>
                    <td className="r num">{eur(p.cost_eur)}</td>
                    <td className="r num">{pct(p.weight)}</td>
                    <td className="r num">
                      {eur(p.dividends_net_12m)}
                      <span className="cell-sub">{pct(p.yield_on_cost_12m)} s/ coste</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
