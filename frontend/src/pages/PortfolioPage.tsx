import { Suspense } from 'react'
import { useUser } from '../auth/AuthProvider'
import { AllocationBars, DividendsChart, KindSplit, QuarterChart } from '../components/charts'
import { IconMountain, IconPlus } from '../components/icons'
import { Empty, KindBadge, Page, PageHeader, PageSkeleton, Reveal, Ticker } from '../components/ui'
import { keys, prefetch, useData } from '../lib/data'
import { date, eur, num, pct, signed, unitPrice } from '../lib/format'
import { Link, useRouter, withQuery } from '../lib/router'
import type { Instrument, Kind, Summary } from '../lib/types'

export function PortfolioPage() {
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
          <PortfolioContent />
        </Reveal>
      </Suspense>
    </Page>
  )
}

type Filter = { kind: Kind | null; ids: number[] }

/** ?tipo=acciones|etfs and ?activos=3,8. Ids that are not (or no longer) in the portfolio are ignored. */
function readFilter(search: URLSearchParams, instruments: Instrument[]): Filter {
  const tipo = search.get('tipo')
  const kind = tipo === 'acciones' ? 'STOCK' : tipo === 'etfs' ? 'ETF' : null
  const wanted = new Set((search.get('activos') ?? '').split(',').map(Number))
  const ids = instruments.filter((i) => wanted.has(i.id) && (!kind || i.kind === kind)).map((i) => i.id)
  return { kind, ids }
}

const KIND_FILTERS = [
  { label: 'Todo', param: null, kind: null },
  { label: 'Acciones', param: 'acciones', kind: 'STOCK' },
  { label: 'ETFs', param: 'etfs', kind: 'ETF' },
] as const

function PortfolioFilters({ instruments, filter }: { instruments: Instrument[]; filter: Filter }) {
  const { search } = useRouter().location
  const visible = filter.kind ? instruments.filter((i) => i.kind === filter.kind) : instruments
  const hasBothKinds = new Set(instruments.map((i) => i.kind)).size > 1
  const toggled = (id: number) => {
    const next = filter.ids.includes(id) ? filter.ids.filter((x) => x !== id) : [...filter.ids, id]
    return withQuery('/cartera', search, { activos: next.length ? next.join(',') : null })
  }
  return (
    <div className="filters">
      {hasBothKinds ? (
        <nav className="segmented" aria-label="Tipo de activo">
          {KIND_FILTERS.map((k) => (
            <Link
              key={k.label}
              href={withQuery('/cartera', search, { tipo: k.param, activos: null })}
              replace
              aria-current={k.kind === filter.kind ? 'page' : undefined}
            >
              {k.label}
            </Link>
          ))}
        </nav>
      ) : null}
      <nav className="chips" aria-label="Filtrar por activo">
        {visible.map((i) => {
          const on = filter.ids.includes(i.id)
          return (
            <Link
              key={i.id}
              href={toggled(i.id)}
              replace
              className="chip"
              aria-current={on ? 'true' : undefined}
              aria-label={`${on ? 'Quitar' : 'Ver solo'} ${i.ticker}${i.name ? `, ${i.name}` : ''}`}
              title={i.name ?? undefined}
              translate="no"
            >
              {i.ticker}
            </Link>
          )
        })}
        {filter.ids.length ? (
          <Link href={withQuery('/cartera', search, { activos: null })} replace className="chip-clear">
            Quitar filtro
          </Link>
        ) : null}
      </nav>
    </div>
  )
}

/** What only makes sense for one asset: replaces the allocation card when a single one is selected. */
function AssetCard({ instrument, summary }: { instrument: Instrument; summary: Summary }) {
  const position = summary.positions[0]
  const { totals } = summary
  return (
    <section className="card card-pad" aria-labelledby="asset-title">
      <div className="section-header">
        <h2 className="section-title" id="asset-title">
          <span translate="no">{instrument.ticker}</span>
          {instrument.name ? ` · ${instrument.name}` : ''}
        </h2>
        <Link
          href={`/activos/${instrument.id}`}
          transition="nav-forward"
          onPointerEnter={() => prefetch(keys.detail(instrument.id))}
          onFocus={() => prefetch(keys.detail(instrument.id))}
        >
          Ver lotes e historial
        </Link>
      </div>
      <dl className="kv">
        <div>
          <dt>Títulos</dt>
          <dd>{num(position?.shares ?? 0)}</dd>
        </div>
        <div>
          <dt>Precio medio de compra</dt>
          <dd>{position ? unitPrice(instrument.kind, position.avg_price) : '—'}</dd>
        </div>
        <div>
          <dt>Coste medio por título</dt>
          <dd>{position ? eur(position.avg_cost_eur) : '—'}</dd>
        </div>
        <div>
          <dt>Ganado (ventas + dividendos)</dt>
          <dd className={Number(totals.earned_total) < 0 ? 'neg' : undefined}>{signed(totals.earned_total)}</dd>
        </div>
        <div>
          <dt>Comisiones pagadas</dt>
          <dd>{eur(totals.fees_eur)}</dd>
        </div>
        <div>
          <dt>Primera compra</dt>
          <dd>{position?.first_buy_date ? date(position.first_buy_date) : '—'}</dd>
        </div>
      </dl>
    </section>
  )
}

function PortfolioContent() {
  const instruments = useData<Instrument[]>(keys.instruments)
  const { location } = useRouter()
  const filter = readFilter(location.search, instruments)
  const summary = useData<Summary>(keys.filteredSummary(filter.kind, filter.ids))
  const thisYear = new Date().getFullYear()
  const filtered = filter.kind !== null || filter.ids.length > 0
  const single = filter.ids.length === 1 ? instruments.find((i) => i.id === filter.ids[0]) : undefined

  if (instruments.length === 0) {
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

  const divYears = [
    ...new Set([
      ...summary.dividends_by_month.map((m) => Number(m.month.slice(0, 4))),
      // The quarterly charts only appear with a filter: their years are only needed then.
      ...(filtered ? summary.quarters.map((q) => q.year) : []),
    ]),
  ]
  if (!divYears.includes(thisYear)) divYears.push(thisYear)
  divYears.sort((a, b) => b - a)
  const requested = Number(location.search.get('anio'))
  const year = divYears.includes(requested) ? requested : thisYear
  const yearDividends = summary.dividends_by_month.filter((m) => m.month.startsWith(`${year}-`))
  const yearNet = yearDividends.reduce((s, m) => s + Number(m.net), 0)
  const realizedThisYear = summary.realized_by_year.find((r) => r.year === thisYear)?.computable_eur ?? '0'

  return (
    <div className="stack">
      {instruments.length > 1 ? <PortfolioFilters instruments={instruments} filter={filter} /> : null}
      <div className="grid-stats">
        <div className="card stat stat-hero">
          <span className="stat-label">Capital invertido</span>
          <span className="stat-value">{eur(summary.totals.invested_eur)}</span>
          <span className="stat-foot">
            {summary.totals.positions} {summary.totals.positions === 1 ? 'posición abierta' : 'posiciones abiertas'}
            {filtered ? (
              <>
                {' '}
                · <span className="num">{pct(summary.totals.weight)}</span> de tu cartera
              </>
            ) : null}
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
              <nav className="segmented" aria-label="Año de los gráficos">
                {(filtered ? divYears : divYears.slice(0, 4)).map((y) => (
                  <Link
                    key={y}
                    href={withQuery('/cartera', location.search, { anio: y === thisYear ? null : String(y) })}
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

        {single ? (
          <AssetCard instrument={single} summary={summary} />
        ) : (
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
        )}
      </div>

      {filtered ? (
        <div className="grid-2 grid-2-even">
          <section className="card card-pad" aria-labelledby="q-invested-title">
            <h2 className="section-title" id="q-invested-title">
              Invertido por trimestre · {year}
            </h2>
            <QuarterChart year={year} quarters={summary.quarters} metric="invested" />
          </section>
          <section className="card card-pad" aria-labelledby="q-earned-title">
            <h2 className="section-title" id="q-earned-title">
              Ganado por trimestre · {year}
            </h2>
            <QuarterChart year={year} quarters={summary.quarters} metric="earned" />
          </section>
        </div>
      ) : null}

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
              <p>
                {filtered ? 'Ya no tienes títulos de lo que has filtrado.' : 'Has vendido todo lo que tenías.'} Tus ventas y dividendos
                siguen en Operaciones y Fiscalidad.
              </p>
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
                    <td className="r num">{unitPrice(p.instrument.kind, p.avg_price)}</td>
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
