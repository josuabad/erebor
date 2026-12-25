import type { Kind, Trade } from './types'

// Spanish formatting everywhere. Formatters are created once (js-cache-function-results).
const LOCALE = 'es-ES'

// useGrouping 'always': es-ES would otherwise print 5142,12 € but 15.142,12 €.
const eurFmt = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'EUR', useGrouping: 'always' })
const eurCompactFmt = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: 'EUR',
  notation: 'compact',
  maximumFractionDigits: 1,
})
const usdFmt = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'USD', maximumFractionDigits: 4, useGrouping: 'always' })
const eurPriceFmt = new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'EUR', maximumFractionDigits: 4, useGrouping: 'always' })
const numFmt = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 8, useGrouping: 'always' })
const rateFmt = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 4, maximumFractionDigits: 6 })
const pctFmt = new Intl.NumberFormat(LOCALE, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 2 })
const dateFmt = new Intl.DateTimeFormat(LOCALE, { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
const dateTimeFmt = new Intl.DateTimeFormat(LOCALE, {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})
const monthFmt = new Intl.DateTimeFormat(LOCALE, { month: 'short', timeZone: 'UTC' })
const monthLongFmt = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' })

const n = (v: string | number | null | undefined) => (v === null || v === undefined || v === '' ? 0 : Number(v))

export const eur = (v: string | number | null | undefined) => eurFmt.format(n(v))
export const eurCompact = (v: string | number) => eurCompactFmt.format(n(v))
/** Price per share: stocks are registered in dollars and ETFs in euros. */
export const unitPrice = (kind: Kind, v: string | number) => (kind === 'ETF' ? eurPriceFmt : usdFmt).format(n(v))
/** An ETF's price in euros. The rate is 1, except in operations registered when ETFs were in dollars. */
export const priceInEur = (op: { price: string; fx_rate: string }) =>
  Number(op.fx_rate) === 1 ? op.price : (Number(op.price) * Number(op.fx_rate)).toFixed(6)
/** Price of a buy or sell, in its currency. */
export const tradePrice = (op: Trade) =>
  unitPrice(op.instrument.kind, op.instrument.kind === 'ETF' ? priceInEur(op) : op.price)
export const num = (v: string | number) => numFmt.format(n(v))
export const rate = (v: string | number) => rateFmt.format(n(v))
export const pct = (v: string | number) => pctFmt.format(n(v))

/** ISO yyyy-mm-dd, rendered without timezone drift. */
export const date = (iso: string) => dateFmt.format(new Date(`${iso}T00:00:00Z`))
/** A moment (ISO, with its time zone) in the local time of this device. */
export const dateTime = (iso: string) => dateTimeFmt.format(new Date(iso))
export const monthShort = (month: number) => monthFmt.format(new Date(Date.UTC(2000, month, 1)))
export const monthLong = (ym: string) => monthLongFmt.format(new Date(`${ym}-01T00:00:00Z`))

export const signed = (v: string | number) => {
  const value = n(v)
  return value > 0 ? `+${eurFmt.format(value)}` : eurFmt.format(value)
}

export const signedPct = (v: number) => `${v > 0 ? '+' : ''}${pctFmt.format(v)}`

/** Class of a result: gains in green, losses in red. */
export const resultTone = (v: number | null) => (v === null || v === 0 ? undefined : v > 0 ? 'pos' : 'neg')

export function todayIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const DECIMAL_RE = /^-?\d+(\.\d+)?$/

/**
 * Accepts what people type in Spain and what brokers print: "1.234,56", "1234,56", "1234.56".
 * Returns a dot-decimal string, or null when it is not a number.
 */
export function parseDecimal(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null
  let s = raw.trim().replace(/\s|€|\$|%/g, '')
  if (!s) return null
  const lastComma = s.lastIndexOf(',')
  const lastDot = s.lastIndexOf('.')
  if (lastComma > -1 && lastDot > -1) {
    // The later separator is the decimal one.
    s = lastComma > lastDot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '')
  } else if (lastComma > -1) {
    s = s.replace(/,/g, (_, i: number) => (i === lastComma ? '.' : ''))
  }
  return DECIMAL_RE.test(s) ? s : null
}

/** Value for an input field: "1234.5" -> "1234,5". */
export const toInput = (v: string | number | null | undefined) =>
  v === null || v === undefined ? '' : String(v).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '').replace('.', ',')

export const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100
