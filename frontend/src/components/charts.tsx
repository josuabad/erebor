import { useEffect, useRef, useState } from 'react'
import { eur, eurCompact, monthLong, monthShort, pct, signed } from '../lib/format'
import type { MonthDividends, Position, QuarterTotals } from '../lib/types'

// ------------------------------------------------------------------ helpers

/** Clean axis maximum and ticks: 1, 2, 2.5, 5 × 10^n. */
function niceScale(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1]
  const raw = max / count
  const pow = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? raw
  const ticks: number[] = []
  for (let v = 0; v <= max + step * 0.001; v += step) ticks.push(v)
  if (ticks[ticks.length - 1]! < max) ticks.push(ticks[ticks.length - 1]! + step)
  return ticks
}

const tickLabel = (v: number) => (v >= 10000 ? eurCompact(v) : eur(v).replace(/,00\s/, ' '))

/** Column with 4px rounded data-end, square at the baseline. */
function columnPath(x: number, y: number, w: number, h: number, round: boolean) {
  if (h <= 0) return ''
  const r = round ? Math.min(4, w / 2, h) : 0
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`
}

/** Like niceScale, but the axis goes below zero when the data does (0 is always a tick). */
function signedScale(min: number, max: number): number[] {
  if (min >= 0) return niceScale(max)
  const step = niceScale(Math.max(max, 0) - min)[1]!
  const first = Math.floor(min / step)
  const last = Math.ceil(Math.max(max, 0) / step)
  return Array.from({ length: last - first + 1 }, (_, i) => (first + i) * step)
}

/** Width of an element, tracked with ResizeObserver (read in an effect, never during render). */
function useWidth<T extends HTMLElement>(initial: number) {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(initial)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

// ------------------------------------------------------------------ dividends per month

const SERIES = [
  { key: 'net', label: 'Neto cobrado', color: 'var(--series-1)' },
  { key: 'origin', label: 'Retención en origen', color: 'var(--series-2)' },
  { key: 'dest', label: 'Retención en España', color: 'var(--series-3)' },
] as const

type SeriesKey = (typeof SERIES)[number]['key']

export function DividendsChart({ year, months }: { year: number; months: MonthDividends[] }) {
  const [hover, setHover] = useState<number | null>(null)
  const byMonth = new Map(months.map((m) => [m.month, m]))
  const data = Array.from({ length: 12 }, (_, i) => {
    const key = `${year}-${String(i + 1).padStart(2, '0')}`
    const m = byMonth.get(key)
    return {
      key,
      index: i,
      net: Number(m?.net ?? 0),
      origin: Number(m?.origin ?? 0),
      dest: Number(m?.dest ?? 0),
      gross: Number(m?.gross ?? 0),
    }
  })
  const ticks = niceScale(Math.max(...data.map((d) => d.net + d.origin + d.dest)))
  const top = ticks[ticks.length - 1]!

  const [ref, measured] = useWidth<HTMLDivElement>(640)
  // The viewBox matches the rendered width, so labels keep their real pixel size on phones.
  const W = Math.max(280, measured)
  const H = W < 480 ? 200 : 240
  const pad = { l: 52, r: 4, t: 12, b: 26 }
  const plotW = W - pad.l - pad.r
  const plotH = H - pad.t - pad.b
  const band = plotW / 12
  const barW = Math.min(24, band * 0.56)
  const y = (v: number) => pad.t + plotH - (v / top) * plotH
  const active = hover === null ? null : data[hover]!

  return (
    <div className="chart" ref={ref}>
      <ul className="legend" aria-hidden="true">
        {SERIES.map((s) => (
          <li key={s.key}>
            <span className="swatch" style={{ background: s.color }} />
            {s.label}
          </li>
        ))}
      </ul>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Dividendos por mes en ${year}: neto, retención en origen y retención en España. La tabla de datos está debajo.`}
        style={{ marginTop: 12 }}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className={t === 0 ? 'baseline' : 'gridline'} x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} />
            <text className="tick" x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end">
              {tickLabel(t)}
            </text>
          </g>
        ))}
        {data.map((d) => {
          const x = pad.l + d.index * band + (band - barW) / 2
          // Stack bottom-up with a 2px surface gap between segments.
          let base = 0
          const segments = SERIES.map((s) => ({ ...s, value: d[s.key as SeriesKey] })).filter((s) => s.value > 0)
          return (
            <g key={d.key}>
              {segments.map((s, i) => {
                const y0 = y(base)
                base += s.value
                const y1 = y(base)
                const gap = i > 0 ? 2 : 0
                return (
                  <path
                    key={s.key}
                    d={columnPath(x, y1, barW, Math.max(0, y0 - y1 - gap), i === segments.length - 1)}
                    fill={s.color}
                  />
                )
              })}
              <text className="tick" x={x + barW / 2} y={H - 6} textAnchor="middle">
                {band < 34 ? monthShort(d.index).slice(0, 1).toUpperCase() : monthShort(d.index).replace('.', '')}
              </text>
              <rect
                className="hit"
                x={pad.l + d.index * band}
                y={pad.t}
                width={band}
                height={plotH}
                rx={6}
                tabIndex={0}
                aria-label={`${monthLong(d.key)}: bruto ${eur(d.gross)}, neto ${eur(d.net)}`}
                onPointerEnter={() => setHover(d.index)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(d.index)}
                onBlur={() => setHover(null)}
              />
            </g>
          )
        })}
      </svg>
      {active ? (
        <div
          className="chart-tooltip"
          style={{
            left: `${((pad.l + active.index * band + band / 2) / W) * 100}%`,
            top: `${(y(active.net + active.origin + active.dest) / H) * 100}%`,
          }}
        >
          <strong>{monthLong(active.key)}</strong>
          <div className="tooltip-row">
            <span>Bruto</span>
            <span className="num">{eur(active.gross)}</span>
          </div>
          {SERIES.map((s) => (
            <div className="tooltip-row" key={s.key}>
              <span>
                <span className="swatch" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="num">{eur(active[s.key as SeriesKey])}</span>
            </div>
          ))}
        </div>
      ) : null}
      <details className="table-toggle">
        <summary>Ver tabla de datos</summary>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Mes</th>
                <th scope="col" className="r">Bruto</th>
                <th scope="col" className="r">Ret. origen</th>
                <th scope="col" className="r">Ret. España</th>
                <th scope="col" className="r">Neto</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.key}>
                  <td style={{ textTransform: 'capitalize' }}>{monthLong(d.key)}</td>
                  <td className="r num">{eur(d.gross)}</td>
                  <td className="r num">{eur(d.origin)}</td>
                  <td className="r num">{eur(d.dest)}</td>
                  <td className="r num">{eur(d.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

// ------------------------------------------------------------------ allocation

/** Share of invested cost per position (single series: no legend, values at the bar end). */
export function AllocationBars({ positions }: { positions: Position[] }) {
  const top = positions.slice(0, 8)
  const rest = positions.slice(8)
  const rows = top.map((p) => ({ label: p.instrument.ticker, weight: Number(p.weight), cost: p.cost_eur }))
  if (rest.length) {
    rows.push({
      label: `Otros (${rest.length})`,
      weight: rest.reduce((s, p) => s + Number(p.weight), 0),
      cost: String(rest.reduce((s, p) => s + Number(p.cost_eur), 0)),
    })
  }
  const max = Math.max(...rows.map((r) => r.weight), 0.0001)
  return (
    <div className="alloc">
      {rows.map((r) => (
        <div
          className="alloc-row"
          key={r.label}
          title={`${r.label}: ${eur(r.cost)} invertidos (${pct(r.weight)})`}
        >
          <span className="ticker-symbol" translate="no" style={{ justifySelf: 'start' }}>
            {r.label}
          </span>
          <div className="alloc-track" aria-hidden="true">
            <div className="alloc-bar" style={{ width: `${(r.weight / max) * 100}%` }} />
          </div>
          <span className="num" style={{ textAlign: 'right' }}>
            {pct(r.weight)}
          </span>
        </div>
      ))}
    </div>
  )
}

const PIE_COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)']

/** Pie sector from `start` to `end` (fractions of the whole, clockwise from 12 o'clock). */
function slicePath(c: number, r: number, start: number, end: number) {
  const at = (f: number) => `${c + r * Math.sin(2 * Math.PI * f)},${c - r * Math.cos(2 * Math.PI * f)}`
  // A full circle has the same start and end point: draw it as two halves.
  if (end - start > 0.9999) return `M${c},${c - r}A${r},${r} 0 1 1 ${c},${c + r}A${r},${r} 0 1 1 ${c},${c - r}Z`
  return `M${c},${c}L${at(start)}A${r},${r} 0 ${end - start > 0.5 ? 1 : 0} 1 ${at(end)}Z`
}

/** Every open position by cost: the five largest plus "Otros"; the table lists them all. */
export function AllocationPie({ positions }: { positions: Position[] }) {
  const [active, setActive] = useState<number | null>(null)
  const total = positions.reduce((s, p) => s + Number(p.cost_eur), 0)
  if (total <= 0) return null

  const rest = positions.slice(PIE_COLORS.length)
  const parts = positions.slice(0, PIE_COLORS.length).map((p, i) => ({
    key: String(p.instrument.id),
    label: p.instrument.ticker,
    name: p.instrument.name,
    value: Number(p.cost_eur),
    color: PIE_COLORS[i]!,
  }))
  if (rest.length) {
    parts.push({
      key: 'rest',
      label: `Otros (${rest.length})`,
      name: null,
      value: rest.reduce((s, p) => s + Number(p.cost_eur), 0),
      color: 'var(--series-other)',
    })
  }
  const slices = parts.map((p, i) => {
    const start = parts.slice(0, i).reduce((s, q) => s + q.value, 0) / total
    return { ...p, start, end: start + p.value / total }
  })
  const SIZE = 240
  const R = 116
  const current = active === null ? null : slices[active]
  const mid = current ? Math.PI * (current.start + current.end) : 0

  return (
    <div className="chart">
      <div className="pie" data-active={current ? '' : undefined}>
        <div className="pie-plot">
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="group" aria-label="Peso de cada activo sobre el capital invertido">
            {slices.map((s, i) =>
              s.value > 0 ? (
                <path
                  key={s.key}
                  className="slice"
                  d={slicePath(SIZE / 2, R, s.start, s.end)}
                  fill={s.color}
                  role="img"
                  tabIndex={0}
                  data-active={i === active ? '' : undefined}
                  aria-label={`${s.label}: ${eur(s.value)}, ${pct(s.value / total)}`}
                  onPointerEnter={() => setActive(i)}
                  onPointerLeave={() => setActive(null)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                />
              ) : null,
            )}
          </svg>
          {current ? (
            <div
              className="chart-tooltip"
              style={{
                left: `${50 + ((R * 0.6 * Math.sin(mid)) / SIZE) * 100}%`,
                top: `${50 - ((R * 0.6 * Math.cos(mid)) / SIZE) * 100}%`,
              }}
            >
              <strong translate="no">{current.label}</strong>
              <div className="tooltip-row">
                <span>Invertido</span>
                <span className="num">{eur(current.value)}</span>
              </div>
              <div className="tooltip-row">
                <span>Peso</span>
                <span className="num">{pct(current.value / total)}</span>
              </div>
            </div>
          ) : null}
        </div>
        <ul className="pie-legend">
          {slices.map((s, i) => (
            <li key={s.key} onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)}>
              <span className="swatch" style={{ background: s.color }} aria-hidden="true" />
              <span className="ticker">
                <span className="ticker-symbol" translate="no">
                  {s.label}
                </span>
                {s.name ? <span className="ticker-name">{s.name}</span> : null}
              </span>
              <span className="num">{eur(s.value)}</span>
              <span className="num">{pct(s.value / total)}</span>
            </li>
          ))}
        </ul>
      </div>
      <details className="table-toggle">
        <summary>Ver tabla de datos</summary>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Activo</th>
                <th scope="col" className="r">Invertido</th>
                <th scope="col" className="r">Peso</th>
              </tr>
            </thead>
            <tbody>
              {positions.map((p) => (
                <tr key={p.instrument.id}>
                  <td translate="no">{p.instrument.ticker}</td>
                  <td className="r num">{eur(p.cost_eur)}</td>
                  <td className="r num">{pct(p.weight)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

// ------------------------------------------------------------------ money per quarter

const QUARTER_METRICS = {
  invested: { label: 'Invertido', color: 'var(--series-1)', format: eur },
  earned: { label: 'Ganado', color: 'var(--series-3)', format: signed },
} as const

/** Four columns (T1-T4) of one year. "earned" may be negative and breaks down into sales and dividends. */
export function QuarterChart({
  year,
  quarters,
  metric,
}: {
  year: number
  quarters: QuarterTotals[]
  metric: keyof typeof QUARTER_METRICS
}) {
  const [hover, setHover] = useState<number | null>(null)
  const [ref, measured] = useWidth<HTMLDivElement>(480)
  const { label, color, format } = QUARTER_METRICS[metric]
  const data = [1, 2, 3, 4].map((quarter, index) => {
    const q = quarters.find((x) => x.year === year && x.quarter === quarter)
    return {
      index,
      name: `T${quarter}`,
      value: Number((metric === 'invested' ? q?.invested_eur : q?.earned_eur) ?? 0),
      sales: Number(q?.sales_gain_eur ?? 0),
      dividends: Number(q?.dividends_net_eur ?? 0),
    }
  })
  const values = data.map((d) => d.value)
  const ticks = signedScale(Math.min(...values), Math.max(...values))
  const bottom = ticks[0]!
  const top = ticks[ticks.length - 1]!

  const W = Math.max(240, measured)
  const H = 220
  // Room above and below the plot for the value printed at the end of each column.
  const pad = { l: 60, r: 4, t: 22, b: bottom < 0 ? 42 : 26 }
  const plotH = H - pad.t - pad.b
  const band = (W - pad.l - pad.r) / 4
  const barW = Math.min(44, band * 0.5)
  const y = (v: number) => pad.t + ((top - v) / (top - bottom)) * plotH
  const active = hover === null ? null : data[hover]!

  return (
    <div className="chart" ref={ref}>
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`${label} por trimestre en ${year}`}>
        {(values.some(Boolean) ? ticks : [0]).map((t) => (
          <g key={t} aria-hidden="true">
            <line className={t === 0 ? 'baseline' : 'gridline'} x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} />
            <text className="tick" x={pad.l - 8} y={y(t)} dy="0.32em" textAnchor="end">
              {tickLabel(t)}
            </text>
          </g>
        ))}
        {data.map((d) => {
          const center = pad.l + d.index * band + band / 2
          const h = Math.abs(y(d.value) - y(0))
          const negative = d.value < 0
          return (
            <g key={d.name}>
              <path
                d={columnPath(center - barW / 2, y(0) - h, barW, h, true)}
                // Below zero the same column hangs from the baseline.
                transform={negative ? `matrix(1 0 0 -1 0 ${2 * y(0)})` : undefined}
                fill={color}
              />
              {/* On the narrowest phones neighbouring labels would collide: tooltip and table carry the values. */}
              {d.value !== 0 && band >= 56 ? (
                <text
                  className="bar-value"
                  x={center}
                  y={y(d.value) + (negative ? 15 : -7)}
                  textAnchor="middle"
                  aria-hidden="true"
                >
                  {eurCompact(d.value)}
                </text>
              ) : null}
              <text className="tick" x={center} y={H - 6} textAnchor="middle" aria-hidden="true">
                {d.name}
              </text>
              <rect
                className="hit"
                x={pad.l + d.index * band}
                y={pad.t}
                width={band}
                height={plotH}
                rx={6}
                tabIndex={0}
                role="img"
                aria-label={
                  metric === 'earned'
                    ? `${d.name} ${year}: ${format(d.value)}; ventas ${signed(d.sales)}, dividendos netos ${eur(d.dividends)}`
                    : `${d.name} ${year}: ${format(d.value)}`
                }
                onPointerEnter={() => setHover(d.index)}
                onPointerLeave={() => setHover(null)}
                onFocus={() => setHover(d.index)}
                onBlur={() => setHover(null)}
              />
            </g>
          )
        })}
      </svg>
      {active ? (
        <div
          className="chart-tooltip"
          style={{
            // Keeps the tooltip inside the card on phones.
            left: Math.min(Math.max(pad.l + active.index * band + band / 2, 100), W - 100),
            top: y(Math.max(active.value, 0)) - 12,
          }}
        >
          <strong>
            {active.name} {year}
          </strong>
          <div className="tooltip-row">
            <span>
              <span className="swatch" style={{ background: color }} />
              {label}
            </span>
            <span className="num">{format(active.value)}</span>
          </div>
          {metric === 'earned' ? (
            <>
              <div className="tooltip-row">
                <span>Ventas</span>
                <span className="num">{signed(active.sales)}</span>
              </div>
              <div className="tooltip-row">
                <span>Dividendos</span>
                <span className="num">{eur(active.dividends)}</span>
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      <details className="table-toggle">
        <summary>Ver tabla de datos</summary>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Trimestre</th>
                {metric === 'earned' ? (
                  <>
                    <th scope="col" className="r">Ventas</th>
                    <th scope="col" className="r">Dividendos</th>
                  </>
                ) : null}
                <th scope="col" className="r">{label}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.name}>
                  <td>{d.name}</td>
                  {metric === 'earned' ? (
                    <>
                      <td className="r num">{signed(d.sales)}</td>
                      <td className="r num">{eur(d.dividends)}</td>
                    </>
                  ) : null}
                  <td className="r num">{format(d.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  )
}

/** Thin segmented bar: acciones vs ETFs. */
export function KindSplit({ stock, etf }: { stock: number; etf: number }) {
  const total = stock + etf
  if (total <= 0) return null
  const parts = [
    { label: 'Acciones', value: stock, color: 'var(--series-1)' },
    { label: 'ETFs', value: etf, color: 'var(--series-3)' },
  ].filter((p) => p.value > 0)
  return (
    <div>
      <div
        className="segbar"
        role="img"
        aria-label={parts.map((p) => `${p.label}: ${eur(p.value)} (${pct(p.value / total)})`).join('; ')}
      >
        {parts.map((p) => (
          <span key={p.label} style={{ flexGrow: p.value, background: p.color }} />
        ))}
      </div>
      <ul className="legend" aria-hidden="true">
        {parts.map((p) => (
          <li key={p.label}>
            <span className="swatch" style={{ background: p.color }} />
            {p.label} · <span className="num">{pct(p.value / total)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
