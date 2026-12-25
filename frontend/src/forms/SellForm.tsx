import { useId, useState, type ReactNode } from 'react'
import { Field } from '../components/Field'
import { Alert } from '../components/ui'
import { keys, useData, useLotsToSell } from '../lib/data'
import {
  date,
  eur,
  num,
  priceInEur,
  resultTone,
  round2,
  signed,
  signedPct,
  toInput,
  todayIso,
  unitPrice,
} from '../lib/format'
import type { Instrument, Sell, SellableLot } from '../lib/types'
import { FormShell, n, OrderNumberField, tradeAmount, useBackTo, useOperationForm } from './kit'

const sumShares = (lots: SellableLot[]) => Number(lots.reduce((sum, lot) => sum + Number(lot.shares), 0).toFixed(8))

/** The lots a sale of these shares takes, oldest first, each with the shares and cost it gives. */
function takeFifo(lots: SellableLot[], shares: number) {
  const taken = new Map<number, number>()
  let left = shares
  let cost = 0
  for (const lot of lots) {
    if (left <= 0) break
    const take = Math.min(left, Number(lot.shares))
    taken.set(lot.buy_id, take)
    cost += (Number(lot.cost_eur) * take) / Number(lot.shares)
    left = Number((left - take).toFixed(8))
  }
  const whole = left === 0 && lots.every((lot) => [undefined, Number(lot.shares)].includes(taken.get(lot.buy_id)))
  return { taken, cost: round2(cost), whole }
}

/**
 * Sales take whole purchases, from the oldest to the newest (FIFO), so the marked ones are always
 * the first of the list and their shares are all the API needs.
 * `initialLots` are the purchases the sale being edited could use on its day.
 */
export function SellForm({
  initial,
  initialLots,
  instrumentId,
}: {
  initial?: Sell
  initialLots?: SellableLot[]
  instrumentId?: string | null
}) {
  const backTo = useBackTo('ventas')
  const instruments = useData<Instrument[]>(keys.instruments)
  // Today's holdings are enough: an asset with none cannot have one more sale, whatever its date.
  const holdings = useData<Record<string, string>>(keys.holdings(todayIso()))

  // Sales registered before whole purchases were required keep their shares when edited.
  const original = initial ? takeFifo(initialLots ?? [], Number(initial.shares)) : null
  const partial = original !== null && !original.whole

  const [instrument, setInstrument] = useState(String(initial?.instrument.id ?? instrumentId ?? ''))
  const [markedIds, setMarkedIds] = useState<number[]>(() => [...(original?.taken.keys() ?? [])])
  const [tradeDate, setTradeDate] = useState(initial?.trade_date ?? todayIso())
  const [amount, setAmount] = useState(toInput(initial?.amount_eur))
  const [price, setPrice] = useState(
    initial ? toInput(initial.instrument.kind === 'ETF' ? priceInEur(initial) : initial.price) : '',
  )
  const [total, setTotal] = useState(toInput(initial?.total_eur))
  const [fx, setFx] = useState(toInput(initial?.fx_rate))

  const available = (id: string) =>
    Number(holdings[id] ?? 0) + (initial && String(initial.instrument.id) === id ? Number(initial.shares) : 0)
  const options = instruments.filter((i) => available(String(i.id)) > 0 || String(i.id) === instrument)
  const selected = instruments.find((i) => String(i.id) === instrument)
  // ETFs are sold in euros: no exchange rate.
  const isEtf = selected?.kind === 'ETF'

  const { lots, loading, error: lotsError } = useLotsToSell(selected?.id ?? null, tradeDate || todayIso(), initial?.id)
  // With another date, the list may lose marked purchases: only the first ones in a row still count.
  const firstUnmarked = lots.findIndex((lot) => !markedIds.includes(lot.buy_id))
  const marked = firstUnmarked === -1 ? lots : lots.slice(0, firstUnmarked)
  const droppedMarks = !partial && !loading && !lotsError && marked.length < markedIds.length

  const sharesN = partial ? Number(initial?.shares) : sumShares(marked)
  const { taken, cost } = takeFifo(lots, sharesN)
  const ready = sharesN > 0 && !loading && !lotsError

  const fxN = n(fx)
  const amountN = n(amount)
  const totalN = n(total)
  const fees = amountN !== null && totalN !== null ? round2(amountN - totalN) : null
  const gain = ready && totalN !== null ? round2(totalN - cost) : null
  const gainPct = gain !== null && cost > 0 ? gain / cost : null
  const expected = ready ? tradeAmount(sharesN, n(price), isEtf ? 1 : fxN) : null
  const mismatch = expected !== null && amountN !== null && Math.abs(expected - amountN) > Math.max(1, amountN * 0.01)

  const { formRef, state, action, pending } = useOperationForm({
    method: initial ? 'PUT' : 'POST',
    path: initial ? `/api/portfolio/sells/${initial.id}` : '/api/portfolio/sells',
    success: initial ? 'Venta actualizada' : 'Venta registrada',
    backTo,
    build: (r) => {
      if (!selected) r.fail('instrument_id', 'Elige qué has vendido.')
      else if (loading) r.fail('lots', 'Espera a que se carguen las compras.')
      else if (sharesN === 0) r.fail('lots', 'Marca al menos una compra.')
      const day = r.required('trade_date')
      const amountValue = r.decimal('amount_eur')
      const priceValue = r.decimal('price')
      const totalValue = r.decimal('total_eur')
      if (Number(totalValue) > Number(amountValue)) {
        r.fail('total_eur', 'El ingreso en cuenta no puede superar al capital de venta.')
      }
      return {
        instrument_id: selected?.id,
        trade_date: day,
        shares: partial ? initial?.shares : sharesN.toFixed(8),
        price: priceValue,
        fx_rate: isEtf ? '1' : r.decimal('fx_rate', { positive: true }),
        amount_eur: amountValue,
        total_eur: totalValue,
        order_number: r.text('order_number') || null,
        notes: r.text('notes') || null,
      }
    },
  })
  const e = state.fields
  // Once saved, the list refreshes before leaving the page: that is not a change of date.
  const dropped = droppedMarks && !pending

  return (
    <FormShell
      formRef={formRef}
      action={action}
      pending={pending}
      error={state.error}
      submitLabel={initial ? 'Guardar Cambios' : 'Registrar Venta'}
      backTo={backTo}
    >
      <fieldset className="fieldset">
        <legend>Qué vendes</legend>
        <Field.Root error={e.instrument_id}>
          <Field.Label>Acción o ETF</Field.Label>
          <Field.Select
            name="instrument_id"
            value={instrument}
            disabled={partial}
            onChange={(ev) => {
              setInstrument(ev.target.value)
              setMarkedIds([])
            }}
          >
            <option value="">Elige un activo…</option>
            {options.map((i) => (
              <option key={i.id} value={i.id}>
                {i.ticker}
                {i.name ? ` · ${i.name}` : ''} ({num(available(String(i.id)))} títulos)
              </option>
            ))}
          </Field.Select>
          <Field.Hint>Solo aparecen los activos de los que tienes títulos.</Field.Hint>
          <Field.Error />
        </Field.Root>
      </fieldset>

      {selected ? (
        <LotPicker
          instrument={selected}
          lots={lots}
          taken={taken}
          locked={partial}
          loading={loading}
          error={lotsError ?? (sharesN === 0 ? e.lots : null)}
          onMark={(count) => setMarkedIds(lots.slice(0, count).map((lot) => lot.buy_id))}
        >
          {partial ? (
            <Alert tone="info">
              Esta venta se registró con una parte de una compra. Puedes corregir sus datos, pero no los títulos: para
              cambiarlos, elimínala y regístrala otra vez.
            </Alert>
          ) : null}
          {dropped ? (
            <Alert>
              Con esa fecha, alguna de las compras que habías marcado no se puede vender y se ha desmarcado. Revisa la
              selección.
            </Alert>
          ) : null}
          <p className="lots-total" aria-live="polite">
            {ready ? (
              <>
                Vendes <strong>{num(sharesN)}</strong> {sharesN === 1 ? 'título' : 'títulos'} que te costaron{' '}
                <strong>{eur(cost)}</strong>.
              </>
            ) : (
              'Ninguna compra marcada.'
            )}
          </p>
        </LotPicker>
      ) : null}

      <fieldset className="fieldset">
        <legend>Datos de la venta</legend>
        <div className="form-grid">
          <Field.Root error={e.trade_date}>
            <Field.Label>Fecha de venta</Field.Label>
            <Field.Input
              name="trade_date"
              type="date"
              max={todayIso()}
              value={tradeDate}
              onChange={(ev) => setTradeDate(ev.target.value)}
            />
            <Field.Error />
          </Field.Root>
          <Field.Root error={e.amount_eur}>
            <Field.Label>Capital de venta (€)</Field.Label>
            <Field.Decimal name="amount_eur" value={amount} onChange={(ev) => setAmount(ev.target.value)} placeholder="2.073,15…" />
            <Field.Hint>
              Antes de comisiones.
              {mismatch ? (
                <strong className="hint-warn">
                  {' '}
                  No cuadra: títulos × precio{isEtf ? '' : ' × cambio'} son {eur(expected)}.
                </strong>
              ) : null}
            </Field.Hint>
            <Field.Error />
          </Field.Root>
          <Field.Root error={e.price}>
            <Field.Label>Precio de venta ({isEtf ? '€' : 'USD'})</Field.Label>
            <Field.Decimal name="price" value={price} onChange={(ev) => setPrice(ev.target.value)} placeholder="450,00…" />
            <Field.Hint>Por título.</Field.Hint>
            <Field.Error />
          </Field.Root>
          <Field.Root error={e.total_eur}>
            <Field.Label>Ingreso en cuenta (€)</Field.Label>
            <Field.Decimal name="total_eur" value={total} onChange={(ev) => setTotal(ev.target.value)} placeholder="2.068,15…" />
            <Field.Hint>Lo que entra en tu cuenta, ya descontadas las comisiones.</Field.Hint>
            <Field.Error />
          </Field.Root>
          {isEtf ? null : (
            <Field.Root error={e.fx_rate}>
              <Field.Label>Cambio USD-EUR</Field.Label>
              <Field.Decimal name="fx_rate" value={fx} onChange={(ev) => setFx(ev.target.value)} placeholder="0,9214…" />
              <Field.Hint>
                Euros por 1 dólar. Si cotiza en euros, escribe 1.
                {fxN !== null && fxN > 1.05 ? (
                  <>
                    {' '}
                    ¿Tu bróker da EUR/USD?{' '}
                    <button type="button" className="hint-action" onClick={() => setFx(toInput((1 / fxN).toFixed(6)))}>
                      Usar 1/{toInput(fxN)}
                    </button>
                  </>
                ) : null}
              </Field.Hint>
              <Field.Error />
            </Field.Root>
          )}
        </div>
      </fieldset>

      <dl className="form-summary" aria-live="polite">
        <div>
          <dt>Comisión de venta</dt>
          <dd className={fees !== null && fees < 0 ? 'neg' : undefined}>{fees !== null ? eur(fees) : '—'}</dd>
        </div>
        <div>
          <dt>Rendimiento (€)</dt>
          <dd className={resultTone(gain)}>{gain !== null ? signed(gain) : '—'}</dd>
        </div>
        <div>
          <dt>Rendimiento (%)</dt>
          <dd className={resultTone(gain)}>{gainPct !== null ? signedPct(gainPct) : '—'}</dd>
        </div>
      </dl>

      <OrderNumberField initial={initial?.order_number} />

      <Field.Root>
        <Field.Label optional="opcional">Notas</Field.Label>
        <Field.Textarea name="notes" defaultValue={initial?.notes ?? ''} maxLength={1000} placeholder="Bróker, motivo…" />
      </Field.Root>
    </FormShell>
  )
}

/** Purchases with shares left, oldest first. Only the next one can be marked; unmarking one unmarks the newer ones. */
function LotPicker({
  instrument,
  lots,
  taken,
  locked,
  loading,
  error,
  onMark,
  children,
}: {
  instrument: Instrument
  lots: SellableLot[]
  /** Shares sold of each marked purchase. */
  taken: Map<number, number>
  locked: boolean
  loading: boolean
  error?: string | null
  /** How many purchases are marked, counting from the oldest. */
  onMark: (count: number) => void
  children: ReactNode
}) {
  const id = useId()
  const all = lots.length > 0 && taken.size === lots.length
  return (
    <fieldset className="fieldset" aria-describedby={`${id}-hint ${id}-error`} aria-busy={loading}>
      <legend>Compras que vendes</legend>
      <div className="lots-header">
        <p className="field-hint" id={`${id}-hint`}>
          Por FIFO, se venden enteras y de la más antigua a la más reciente.
        </p>
        {lots.length > 1 && !locked ? (
          <button type="button" className="hint-action lots-all" onClick={() => onMark(all ? 0 : lots.length)}>
            {all ? 'Desmarcar todas' : 'Marcar todas'}
          </button>
        ) : null}
      </div>
      {lots.length > 0 ? (
        <ol className="lots">
          {lots.map((lot, index) => {
            const sold = taken.get(lot.buy_id)
            const left = Number(lot.shares)
            return (
              <li key={lot.buy_id}>
                <label className="lot">
                  <input
                    type="checkbox"
                    // The form focuses the field called like the error: the first box.
                    id={index === 0 ? 'lots' : undefined}
                    checked={sold !== undefined}
                    disabled={locked || index > taken.size}
                    onChange={(ev) => onMark(ev.target.checked ? index + 1 : index)}
                  />
                  <span className="lot-main">
                    {date(lot.date)}
                    {lot.order_number ? (
                      <span className="cell-sub">
                        Orden{' '}
                        <span className="mono" translate="no">
                          {lot.order_number}
                        </span>
                      </span>
                    ) : null}
                  </span>
                  <span className="lot-figure">
                    {sold !== undefined && sold < left ? `${num(sold)} de ` : ''}
                    {num(left)} {left === 1 ? 'título' : 'títulos'}
                    {left < Number(lot.bought_shares) ? (
                      <span className="cell-sub">Quedan de {num(lot.bought_shares)}</span>
                    ) : null}
                  </span>
                  <span className="lot-figure">
                    <strong>{eur(lot.cost_eur)}</strong>
                    <span className="cell-sub">a {unitPrice(instrument.kind, lot.price)}</span>
                  </span>
                </label>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="muted">{loading ? 'Cargando compras…' : 'No tenías títulos de este activo en esa fecha.'}</p>
      )}
      {children}
      {error ? (
        <p className="field-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      ) : null}
    </fieldset>
  )
}
