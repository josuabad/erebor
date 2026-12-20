import { Suspense } from 'react'
import { IconScale } from '../components/icons'
import { Alert, Empty, Page, PageHeader, PageSkeleton, Reveal, Ticker } from '../components/ui'
import { keys, useData } from '../lib/data'
import { date, eur, num, pct, signed } from '../lib/format'
import { Link, useRouter, withQuery } from '../lib/router'
import type { Kind, SalesTotals, TaxReport, TaxSale } from '../lib/types'

export function TaxPage() {
  return (
    <Page>
      <PageHeader
        title="Fiscalidad"
        subtitle="Lo que necesitas para la declaración de la renta (IRPF): dividendos, ganancias y pérdidas por FIFO y una estimación de la base del ahorro."
      />
      <Suspense fallback={<PageSkeleton />}>
        <Reveal>
          <TaxContent />
        </Reveal>
      </Suspense>
    </Page>
  )
}

function TaxContent() {
  const { location } = useRouter()
  const { years } = useData<{ years: number[] }>(keys.taxYears)
  // By default show the year being declared: the previous one until June, then the current one.
  const now = new Date()
  const defaultYear = now.getMonth() < 6 && years.includes(now.getFullYear() - 1) ? now.getFullYear() - 1 : now.getFullYear()
  const requested = Number(location.search.get('anio'))
  const year = years.includes(requested) ? requested : defaultYear

  return (
    <div className="stack">
      <div className="toolbar">
        <nav className="segmented" aria-label="Ejercicio fiscal">
          {years.map((y) => (
            <Link
              key={y}
              href={withQuery('/fiscal', location.search, { anio: String(y) })}
              replace
              aria-current={y === year ? 'page' : undefined}
            >
              {y}
            </Link>
          ))}
        </nav>
        <span className="section-note">Renta {year}, se presenta entre abril y junio de {year + 1}</span>
      </div>
      <Suspense fallback={<PageSkeleton />}>
        <Report year={year} />
      </Suspense>
    </div>
  )
}

function Report({ year }: { year: number }) {
  const r = useData<TaxReport>(keys.tax(year))
  const est = r.estimate
  const hasActivity = r.sales.length > 0 || r.dividends.length > 0
  const result = Number(est.result)

  return (
    <div className="stack">
      <Alert tone="info">
        Estimación orientativa calculada solo con lo registrado en EREBOR. Tu base del ahorro real incluye también intereses,
        fondos y pérdidas de años anteriores. Comprueba siempre los datos fiscales que te ofrece la Agencia Tributaria.
      </Alert>

      {!hasActivity ? (
        <div className="card">
          <Empty icon={<IconScale />} title={`Sin dividendos ni ventas en ${year}`}>
            <p>Este año no hay nada que declarar por tus acciones y ETFs, aparte de la información de tu cartera a 31 de diciembre.</p>
          </Empty>
        </div>
      ) : (
        <div className="grid-2">
          <section className="card card-pad" aria-labelledby="est-title">
            <div className="section-header">
              <h2 className="section-title" id="est-title">
                Estimación de la base del ahorro
              </h2>
            </div>
            <dl className="estimate">
              <div>
                <dt>
                  Dividendos íntegros <span className="casilla">0029</span>
                </dt>
                <dd>{eur(est.dividends_gross)}</dd>
              </div>
              <div>
                <dt>Ganancias y pérdidas computables</dt>
                <dd className={Number(est.gains_net) < 0 ? 'neg' : undefined}>{signed(est.gains_net)}</dd>
              </div>
              {Number(est.losses_offset_against_dividends) > 0 ? (
                <div>
                  <dt>Pérdidas compensadas con dividendos (máx. 25 %)</dt>
                  <dd>−{eur(est.losses_offset_against_dividends)}</dd>
                </div>
              ) : null}
              <div>
                <dt>Base liquidable del ahorro</dt>
                <dd>{eur(est.savings_base)}</dd>
              </div>
              <div>
                <dt>
                  Cuota íntegra <span className="faint">(tipo medio {pct(est.effective_rate)})</span>
                </dt>
                <dd>{eur(est.tax)}</dd>
              </div>
              <div>
                <dt>
                  Deducción por doble imposición <span className="casilla">0588</span>
                </dt>
                <dd>−{eur(est.double_taxation_deduction)}</dd>
              </div>
              <div>
                <dt>
                  Retenciones ya practicadas en España <span className="casilla">0596</span>
                </dt>
                <dd>−{eur(est.withholding_dest)}</dd>
              </div>
              <div className="total">
                <dt>{result >= 0 ? 'Resultado estimado a pagar' : 'Resultado estimado a devolver'}</dt>
                <dd className={result > 0 ? 'neg' : 'pos'}>{eur(Math.abs(result))}</dd>
              </div>
            </dl>
            {Number(est.losses_carry_forward) > 0 ? (
              <p className="section-note" style={{ marginTop: 12 }}>
                Quedan <strong>{eur(est.losses_carry_forward)}</strong> de pérdidas para compensar en los 4 años siguientes.
              </p>
            ) : null}
          </section>

          <section className="card card-pad" aria-labelledby="brackets-title">
            <div className="section-header">
              <h2 className="section-title" id="brackets-title">
                Escala del ahorro {year}
              </h2>
            </div>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Base</th>
                  <th scope="col" className="r">Tipo</th>
                </tr>
              </thead>
              <tbody>
                {r.brackets.map((b, i) => {
                  const from = i === 0 ? 0 : Number(r.brackets[i - 1]!.up_to)
                  return (
                    <tr key={b.rate}>
                      <td className="num">
                        {b.up_to ? `${eur(from)} – ${eur(b.up_to)}` : `Desde ${eur(from)}`}
                      </td>
                      <td className="r num">{pct(b.rate)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </section>
        </div>
      )}

      <DividendsSection report={r} />
      <SalesSection report={r} kind="STOCK" />
      <SalesSection report={r} kind="ETF" />
      <HoldingsSection report={r} />
      <Notes />
    </div>
  )
}

function DividendsSection({ report: r }: { report: TaxReport }) {
  if (r.dividends.length === 0) return null
  const t = r.dividends_totals
  return (
    <section className="section" aria-labelledby="tax-div">
      <div className="section-header">
        <h2 className="section-title" id="tax-div">
          Rendimientos del capital mobiliario: dividendos
        </h2>
        <p className="section-note">Se declaran por su importe íntegro (bruto) en euros</p>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Activo</th>
              <th scope="col" className="r">Cobros</th>
              <th scope="col" className="r">Bruto</th>
              <th scope="col" className="r">Ret. origen</th>
              <th scope="col" className="r">Deducible DDI</th>
              <th scope="col" className="r">Ret. España</th>
              <th scope="col" className="r">Neto</th>
            </tr>
          </thead>
          <tbody>
            {r.dividends.map((d) => (
              <tr key={d.instrument.id}>
                <td>
                  <Ticker instrument={d.instrument} href={`/activos/${d.instrument.id}`} />
                  <span className="cell-sub">
                    {d.instrument.country} · convenio {pct(d.instrument.treaty_rate)}
                  </span>
                </td>
                <td className="r num">{d.count}</td>
                <td className="r num">{eur(d.gross)}</td>
                <td className="r num">{eur(d.origin)}</td>
                <td className="r num">{eur(d.ddi)}</td>
                <td className="r num">{eur(d.dest)}</td>
                <td className="r num">{eur(d.net)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Total</td>
              <td className="r num">
                {eur(t.gross)} <span className="casilla">0029</span>
              </td>
              <td className="r num">{eur(t.origin)}</td>
              <td className="r num">
                {eur(t.ddi)} <span className="casilla">0588</span>
              </td>
              <td className="r num">
                {eur(t.dest)} <span className="casilla">0596</span>
              </td>
              <td className="r num">{eur(t.net)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {Number(t.origin) - Number(t.ddi) >= 0.5 ? (
        <p className="section-note" style={{ marginTop: 10 }}>
          {eur(Number(t.origin) - Number(t.ddi))} de retención en origen superan el límite del convenio: no son deducibles en
          España, pero puedes reclamarlos al país de origen.
        </p>
      ) : null}
    </section>
  )
}

const SALES_LABEL: Record<Kind, { title: string; note: string }> = {
  STOCK: {
    title: 'Ganancias y pérdidas: acciones admitidas a negociación',
    note: 'Transmisión de acciones negociadas en mercados oficiales',
  },
  ETF: {
    title: 'Ganancias y pérdidas: ETFs (acciones y participaciones de IIC)',
    note: 'Los ETFs no permiten traspasos sin tributar: cada venta tributa',
  },
}

function SalesSection({ report: r, kind }: { report: TaxReport; kind: Kind }) {
  const sales = r.sales.filter((s) => s.instrument.kind === kind)
  if (sales.length === 0) return null
  const t: SalesTotals = r.sales_totals[kind]
  return (
    <section className="section" aria-labelledby={`tax-${kind}`}>
      <div className="section-header">
        <h2 className="section-title" id={`tax-${kind}`}>
          {SALES_LABEL[kind].title}
        </h2>
        <p className="section-note">{SALES_LABEL[kind].note}</p>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Transmisión</th>
              <th scope="col">Activo</th>
              <th scope="col" className="r">Títulos</th>
              <th scope="col" className="r">Valor transmisión</th>
              <th scope="col" className="r">Valor adquisición</th>
              <th scope="col" className="r">Resultado</th>
              <th scope="col" className="r">Computable</th>
            </tr>
          </thead>
          <tbody>
            {sales.map((s) => (
              <SaleRow key={s.sell_id} sale={s} />
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={3}>Total {kind === 'ETF' ? 'ETFs' : 'acciones'}</td>
              <td className="r num">{eur(t.proceeds ?? 0)}</td>
              <td className="r num">{eur(t.cost ?? 0)}</td>
              <td />
              <td className={`r num ${Number(t.computable ?? 0) < 0 ? 'neg' : 'pos'}`}>{signed(t.computable ?? 0)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  )
}

function SaleRow({ sale: s }: { sale: TaxSale }) {
  const gain = Number(s.gain_eur)
  const deferred = Number(s.deferred_loss_eur)
  const released = Number(s.released_loss_eur)
  return (
    <tr>
      <td className="num">{date(s.date)}</td>
      <td>
        <Ticker instrument={s.instrument} href={`/activos/${s.instrument.id}`} showName={false} />
        {s.instrument.isin ? <span className="cell-sub mono">{s.instrument.isin}</span> : null}
      </td>
      <td className="r num">{num(s.shares)}</td>
      <td className="r num">{eur(s.proceeds_eur)}</td>
      <td className="r num">
        {eur(s.cost_eur)}
        <span className="cell-sub">
          {s.matches.map((m) => `${num(m.shares)} del ${date(m.date)}`).join(' · ')}
        </span>
      </td>
      <td className={`r num ${gain < 0 ? 'neg' : 'pos'}`}>{signed(gain)}</td>
      <td className="r num">
        <strong>{signed(s.computable_eur)}</strong>
        {deferred > 0 ? <span className="cell-sub">{eur(deferred)} diferidos (regla 2 meses)</span> : null}
        {released > 0 ? <span className="cell-sub">Incluye −{eur(released)} de pérdidas diferidas</span> : null}
      </td>
    </tr>
  )
}

function HoldingsSection({ report: r }: { report: TaxReport }) {
  if (r.year_end_holdings.length === 0) return null
  const over720 = Number(r.year_end_cost_eur) > Number(r.modelo_720_threshold_eur)
  return (
    <section className="section" aria-labelledby="tax-hold">
      <div className="section-header">
        <h2 className="section-title" id="tax-hold">
          Cartera a 31 de diciembre de {r.year}
        </h2>
        <p className="section-note">A precio de adquisición</p>
      </div>
      {over720 ? (
        <div style={{ marginBottom: 14 }}>
          <Alert>
            Tu cartera supera los {eur(r.modelo_720_threshold_eur)} a coste. Si tus valores están depositados en un bróker
            extranjero, revisa si debes presentar el <strong>Modelo 720</strong> (se valora a precio de mercado a 31/12, de enero
            a marzo de {r.year + 1}).
          </Alert>
        </div>
      ) : null}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Activo</th>
              <th scope="col" className="r">Títulos</th>
              <th scope="col" className="r">Coste</th>
            </tr>
          </thead>
          <tbody>
            {r.year_end_holdings.map((h) => (
              <tr key={h.instrument.id}>
                <td>
                  <Ticker instrument={h.instrument} href={`/activos/${h.instrument.id}`} />
                  {Number(h.pending_deferred_loss_eur) > 0 ? (
                    <span className="cell-sub">{eur(h.pending_deferred_loss_eur)} de pérdidas diferidas pendientes</span>
                  ) : null}
                </td>
                <td className="r num">{num(h.shares)}</td>
                <td className="r num">{eur(h.cost_eur)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Total</td>
              <td className="r num">{eur(r.year_end_cost_eur)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  )
}

function Notes() {
  return (
    <section className="section card card-pad" aria-labelledby="tax-notes">
      <h2 className="section-title" id="tax-notes" style={{ marginBottom: 12 }}>
        Cómo calcula EREBOR
      </h2>
      <ul className="notes">
        <li>
          <strong>FIFO</strong> (art. 37.2 LIRPF): en cada venta salen primero los títulos más antiguos del mismo valor.
        </li>
        <li>
          <strong>Valor de adquisición</strong> = importe total con comisiones. <strong>Valor de transmisión</strong> = importe
          neto recibido. Ambos en euros al cambio del día de la operación.
        </li>
        <li>
          <strong>Regla de los dos meses</strong> (art. 33.5.f): una pérdida no se computa si recompras valores homogéneos dos
          meses antes o después de la venta; se integra cuando vendes esos títulos.
        </li>
        <li>
          <strong>Compensación</strong> (art. 49): las pérdidas patrimoniales compensan hasta el 25 % de los rendimientos del
          capital mobiliario; el resto, en los 4 años siguientes.
        </li>
        <li>
          <strong>Doble imposición internacional</strong> (art. 80): se deduce lo retenido en origen hasta el límite del
          convenio (15 % en EE. UU.) y nunca más de lo que pagarías en España por esas rentas.
        </li>
        <li>Los números de casilla son orientativos y pueden cambiar de un año a otro en Renta WEB.</li>
      </ul>
    </section>
  )
}
