// Shapes returned by the API. Money and quantities arrive as decimal strings.
export type Decimal = string
export type Kind = 'STOCK' | 'ETF'
export type Role = 'admin' | 'user'

export interface User {
  id: string
  username: string
  display_name: string
  role: Role
  is_active: boolean
  created_at: string
  last_login_at: string | null
}

export interface Instrument {
  id: number
  kind: Kind
  ticker: string
  isin: string | null
  name: string | null
  country: string
  treaty_rate: Decimal
}

/** Fields shared by buys and sells. Prices: USD for stocks, EUR for ETFs (see `unitPrice`). */
export interface Trade {
  id: number
  instrument: Instrument
  trade_date: string
  shares: Decimal
  price: Decimal
  fx_rate: Decimal
  amount_eur: Decimal
  total_eur: Decimal
  fees_eur: Decimal
  order_number: string | null
  notes: string | null
}

export interface Buy extends Trade {
  /** ETFs only. */
  market: string | null
}

export interface Sell extends Trade {
  cost_eur: Decimal | null
  gain_eur: Decimal | null
  computable_eur: Decimal | null
}

export interface Dividend {
  id: number
  instrument: Instrument
  pay_date: string
  shares: Decimal
  gross_eur: Decimal
  net_eur: Decimal
  withholding_origin_eur: Decimal
  withholding_dest_eur: Decimal
  notes: string | null
}

export interface Position {
  instrument: Instrument
  shares: Decimal
  cost_eur: Decimal
  avg_cost_eur: Decimal
  avg_price: Decimal
  weight: Decimal
  dividends_net_12m: Decimal
  dividends_net_total: Decimal
  yield_on_cost_12m: Decimal
  first_buy_date: string | null
}

export interface MonthDividends {
  month: string
  gross: Decimal
  net: Decimal
  origin: Decimal
  dest: Decimal
}

export interface QuarterTotals {
  year: number
  quarter: number
  /** Purchases with commissions; sales are not subtracted. */
  invested_eur: Decimal
  /** Real gain of the sales, not the IRPF computable one. */
  sales_gain_eur: Decimal
  dividends_net_eur: Decimal
  earned_eur: Decimal
}

export interface Summary {
  totals: {
    invested_eur: Decimal
    /** Share of the whole portfolio: 1 without filters. */
    weight: Decimal
    fees_eur: Decimal
    positions: number
    instruments: number
    dividends_net_total: Decimal
    dividends_gross_total: Decimal
    dividends_net_12m: Decimal
    realized_total: Decimal
    earned_total: Decimal
    sales_gain_total: Decimal
  }
  invested_by_kind: Record<Kind, Decimal>
  positions: Position[]
  dividends_by_month: MonthDividends[]
  realized_by_year: { year: number; computable_eur: Decimal }[]
  quarters: QuarterTotals[]
  years: number[]
}

export interface ImportCounts {
  buys: number
  sells: number
  dividends: number
}

export interface ImportReport {
  added: ImportCounts
  skipped: ImportCounts
  order_numbers_filled: number
  errors: string[]
}

export interface Lot {
  buy_id: number
  date: string
  shares: Decimal
  cost_eur: Decimal
  unit_cost_eur: Decimal
  price: Decimal
  deferred_loss_eur: Decimal
}

/** A purchase a sale can use: `shares` and `cost_eur` are what earlier sales left of it. */
export interface SellableLot {
  buy_id: number
  date: string
  shares: Decimal
  bought_shares: Decimal
  /** USD for stocks, EUR for ETFs. */
  price: Decimal
  cost_eur: Decimal
  order_number: string | null
}

export interface LotsToSell {
  instrument_id: number
  on: string
  /** Oldest first. */
  lots: SellableLot[]
}

export interface InstrumentDetail {
  instrument: Instrument
  country_name: string
  shares: Decimal
  cost_eur: Decimal
  avg_cost_eur: Decimal
  avg_price: Decimal
  realized_eur: Decimal
  pending_deferred_loss_eur: Decimal
  dividends_net_total: Decimal
  dividends_gross_total: Decimal
  lots: Lot[]
  buys: Buy[]
  sells: Sell[]
  dividends: Dividend[]
}

export interface TaxSale {
  sell_id: number
  instrument: Instrument
  date: string
  shares: Decimal
  proceeds_eur: Decimal
  cost_eur: Decimal
  gain_eur: Decimal
  deferred_loss_eur: Decimal
  released_loss_eur: Decimal
  computable_eur: Decimal
  matches: { buy_id: number; date: string; shares: Decimal; cost_eur: Decimal }[]
}

export interface SalesTotals {
  proceeds?: Decimal
  cost?: Decimal
  computable?: Decimal
  deferred?: Decimal
  released?: Decimal
  gains?: Decimal
  losses?: Decimal
}

export interface TaxDividendRow {
  instrument: Instrument
  count: number
  gross: Decimal
  origin: Decimal
  dest: Decimal
  net: Decimal
  ddi: Decimal
}

export interface TaxReport {
  year: number
  sales: TaxSale[]
  sales_totals: Record<Kind, SalesTotals>
  dividends: TaxDividendRow[]
  dividends_totals: { gross: Decimal; origin: Decimal; dest: Decimal; net: Decimal; ddi: Decimal }
  estimate: {
    dividends_gross: Decimal
    gains_net: Decimal
    losses_offset_against_dividends: Decimal
    savings_base: Decimal
    tax: Decimal
    effective_rate: Decimal
    double_taxation_raw: Decimal
    double_taxation_deduction: Decimal
    withholding_dest: Decimal
    result: Decimal
    losses_carry_forward: Decimal
  }
  brackets: { up_to: Decimal | null; rate: Decimal }[]
  year_end_holdings: { instrument: Instrument; shares: Decimal; cost_eur: Decimal; pending_deferred_loss_eur: Decimal }[]
  year_end_cost_eur: Decimal
  pending_deferred_loss_eur: Decimal
  modelo_720_threshold_eur: Decimal
}

export interface BackupCopy {
  /** Only administrators receive it in the status. */
  name?: string
  date: string
  kind: 'cambio' | 'mensual' | 'manual' | 'antes-de-restaurar' | 'antigua'
  /** Of the whole family. Null when the copy cannot be read or is of the old format. */
  operations: number | null
}

export interface BackupRequest {
  /** Null while it is queued. */
  id: string | null
  action: 'copy' | 'restore' | 'onedrive' | null
  state: 'queued' | 'running' | 'done' | 'failed' | 'interrupted'
  message: string | null
  finished: string | null
}

export interface BackupStatus {
  service: 'ok' | 'starting' | 'silent'
  last: BackupCopy | null
  pending_since: string | null
  request: BackupRequest | null
  alerts: ('silent' | 'failed' | 'pending' | 'onedrive' | 'excel')[]
  /** Only for administrators. */
  onedrive?: { marked?: string | null; pending_since?: string | null; copy?: string }
}

export const BACKUP_KIND_LABEL: Record<BackupCopy['kind'], string> = {
  cambio: 'Tras un cambio',
  mensual: 'Mensual',
  manual: 'A petición',
  'antes-de-restaurar': 'Antes de restaurar',
  antigua: 'Formato antiguo',
}

export const KIND_LABEL: Record<Kind, string> = { STOCK: 'Acción', ETF: 'ETF' }
