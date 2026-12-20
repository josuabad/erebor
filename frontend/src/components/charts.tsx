import { useEffect, useRef, useState } from 'react'
import { eur, eurCompact, monthLong, monthShort, pct } from '../lib/format'
import type { MonthDividends, Position } from '../lib/types'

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
