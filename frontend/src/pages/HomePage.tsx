import { Suspense } from 'react'
import { useUser } from '../auth/AuthProvider'
import { AllocationPie, QuarterChart } from '../components/charts'
import { IconMountain, IconPlus } from '../components/icons'
import { Empty, Page, PageHeader, PageSkeleton, Reveal } from '../components/ui'
import { keys, useData } from '../lib/data'
import { eur, signed } from '../lib/format'
import { Link, useRouter, withQuery } from '../lib/router'
import type { Summary } from '../lib/types'

export function HomePage() {
  const user = useUser()
  return (
    <Page>
      <PageHeader eyebrow={`Hola, ${user.display_name}`} title="Inicio" subtitle="Lo que has invertido y lo que has ganado." />
      <Suspense fallback={<PageSkeleton />}>
        <Reveal>
          <HomeContent />
        </Reveal>
      </Suspense>
    </Page>
  )
}

const valueClass = (value: string) => (Number(value) < 0 ? 'stat-value neg' : 'stat-value')

function HomeContent() {
  const { totals, positions, quarters } = useData<Summary>(keys.summary)
  const { location } = useRouter()

  if (totals.instruments === 0) {
    return (
      <div className="card">
        <Empty icon={<IconMountain />} title="¡Empieza a registrar tus movimientos!">
          <p>Cuando registres tu primera compra, aquí verás cuánto has invertido, cuánto has ganado y cómo se reparte tu cartera.</p>
          <Link href="/operaciones/nueva" transition="nav-forward" className="btn btn-primary">
            <IconPlus />
            Registrar Primera Compra
          </Link>
        </Empty>
      </div>
    )
  }

  const now = new Date()
  const thisYear = now.getFullYear()
  const thisQuarter = Math.floor(now.getMonth() / 3) + 1
  const current = quarters.find((q) => q.year === thisYear && q.quarter === thisQuarter)
  const earnedNow = current?.earned_eur ?? '0'
  const years = [...new Set([thisYear, ...quarters.map((q) => q.year)])].sort((a, b) => b - a)
  const requested = Number(location.search.get('anio'))
  const year = years.includes(requested) ? requested : thisYear
  const inYear = quarters.filter((q) => q.year === year)
  const investedInYear = inYear.reduce((s, q) => s + Number(q.invested_eur), 0)
  const earnedInYear = inYear.reduce((s, q) => s + Number(q.earned_eur), 0)

  return (
    <div className="stack">
      <div className="grid-stats">
        <div className="card stat stat-hero">
          <span className="stat-label">Invertido hoy</span>
          <span className="stat-value">{eur(totals.invested_eur)}</span>
          <span className="stat-foot">Coste de lo que mantienes, con comisiones</span>
        </div>
        <div className="card stat">
          <span className="stat-label">Ganado en total</span>
          <span className={valueClass(totals.earned_total)}>{signed(totals.earned_total)}</span>
          <span className="stat-foot">
            Ventas <span className="num">{signed(totals.sales_gain_total)}</span> · Dividendos netos{' '}
            <span className="num">{eur(totals.dividends_net_total)}</span>
          </span>
        </div>
        <div className="card stat">
          <span className="stat-label">Invertido este trimestre</span>
          <span className="stat-value">{eur(current?.invested_eur)}</span>
          <span className="stat-foot">
            Compras del T{thisQuarter} de {thisYear}
          </span>
        </div>
        <div className="card stat">
          <span className="stat-label">Ganado este trimestre</span>
          <span className={valueClass(earnedNow)}>{signed(earnedNow)}</span>
          <span className="stat-foot">
            Ventas y dividendos del T{thisQuarter} de {thisYear}
          </span>
        </div>
      </div>

      <section className="card card-pad" aria-labelledby="pie-title">
        <div className="section-header">
          <h2 className="section-title" id="pie-title">
            Tus acciones y ETFs
          </h2>
          <p className="section-note">Peso sobre el capital invertido</p>
        </div>
        {Number(totals.invested_eur) > 0 ? (
          <AllocationPie positions={positions} />
        ) : (
          <p className="section-note">Ahora mismo no tienes posiciones abiertas que repartir.</p>
        )}
      </section>

      <section className="section" aria-labelledby="quarters-title">
        <div className="section-header">
          <h2 className="section-title" id="quarters-title">
            Por trimestre
          </h2>
          {years.length > 1 ? (
            <nav className="segmented" aria-label="Año de los trimestres">
              {years.map((y) => (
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
        <div className="grid-2 grid-2-even">
          <section className="card card-pad" aria-labelledby="invested-title">
            <div className="section-header">
              <h3 className="section-title" id="invested-title">
                Dinero invertido
              </h3>
              <p className="section-note">
                {year}: <span className="num">{eur(investedInYear)}</span>
              </p>
            </div>
            <QuarterChart year={year} quarters={quarters} metric="invested" />
          </section>
          <section className="card card-pad" aria-labelledby="earned-title">
            <div className="section-header">
              <h3 className="section-title" id="earned-title">
                Dinero ganado
              </h3>
              <p className="section-note">
                {year}: <span className="num">{signed(earnedInYear)}</span>
              </p>
            </div>
            <QuarterChart year={year} quarters={quarters} metric="earned" />
          </section>
        </div>
      </section>

      <div className="section-note">
        <p>
          <strong>Invertido por trimestre</strong> suma tus compras sin restar las ventas: si has vendido algo, sumará más que
          «Invertido hoy».
        </p>
        <p>
          <strong>Ganado</strong> son los dividendos netos más el resultado real de tus ventas. Puede no coincidir con Fiscalidad,
          donde la regla de los dos meses aplaza algunas pérdidas. No incluye lo que haya subido o bajado lo que aún no has
          vendido, porque EREBOR no consulta cotizaciones.
        </p>
      </div>
    </div>
  )
}
