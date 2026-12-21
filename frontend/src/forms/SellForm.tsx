import { useState } from 'react'
import { Field } from '../components/Field'
import { Alert } from '../components/ui'
import { keys, useData, useOptionalData } from '../lib/data'
import { eur, num, round2, toInput, todayIso } from '../lib/format'
import type { Instrument, Sell } from '../lib/types'
import { FormShell, n, tradeAmount, useBackTo, useOperationForm } from './kit'

export function SellForm({ initial, instrumentId }: { initial?: Sell; instrumentId?: string | null }) {
  const backTo = useBackTo('ventas')
  const instruments = useData<Instrument[]>(keys.instruments)

  const [instrument, setInstrument] = useState(String(initial?.instrument.id ?? instrumentId ?? ''))
  const [tradeDate, setTradeDate] = useState(initial?.trade_date ?? todayIso())
  const [shares, setShares] = useState(toInput(initial?.shares))
  const [price, setPrice] = useState(toInput(initial?.price))
  const [fx, setFx] = useState(toInput(initial?.fx_rate))
  const [amount, setAmount] = useState(toInput(initial?.amount_eur))
  const [total, setTotal] = useState(toInput(initial?.total_eur))

  const holdings = useOptionalData<Record<string, string>>(tradeDate ? keys.holdings(tradeDate) : null) ?? {}
  // When editing, the sale itself already reduced the holdings: add it back.
  const available = (id: string) =>
    Number(holdings[id] ?? 0) + (initial && String(initial.instrument.id) === id ? Number(initial.shares) : 0)
  const options = instruments.filter((i) => available(String(i.id)) > 0 || String(i.id) === instrument)

  const sharesN = n(shares)
  const computedAmount = tradeAmount(sharesN, n(price), n(fx))
  const amountN = n(amount) ?? computedAmount
  const totalN = n(total) ?? amountN
  const fees = amountN !== null && totalN !== null ? round2(amountN - totalN) : null
  const max = instrument ? available(instrument) : 0

  const { formRef, state, action, pending } = useOperationForm({
    method: initial ? 'PUT' : 'POST',
    path: initial ? `/api/portfolio/sells/${initial.id}` : '/api/portfolio/sells',
    success: initial ? 'Venta actualizada' : 'Venta registrada',
    backTo,
    build: (r) => {
      const amountValue = r.decimal('amount_eur', {
        fallback: tradeAmount(n(r.text('shares')), n(r.text('price')), n(r.text('fx_rate'))),
      })
      const totalValue = r.decimal('total_eur', { fallback: n(amountValue) })
      if (Number(totalValue) > Number(amountValue)) {
        r.fail('total_eur', 'El neto recibido no puede superar al importe bruto.')
      }
      return {
        instrument_id: Number(r.required('instrument_id', 'Elige qué has vendido.')),
        trade_date: r.required('trade_date'),
        shares: r.decimal('shares', { positive: true }),
        price: r.decimal('price'),
        fx_rate: r.decimal('fx_rate', { positive: true }),
        amount_eur: amountValue,
        total_eur: totalValue,
        order_number: r.text('order_number') || null,
        notes: r.text('notes') || null,
      }
    },
  })
  const e = state.fields

  return (
    <FormShell
      formRef={formRef}
      action={action}
      pending={pending}
      error={state.error}
      submitLabel={initial ? 'Guardar Cambios' : 'Registrar Venta'}
      backTo={backTo}
    >
      <Alert tone="info">
        Hacienda calcula la ganancia por <strong>FIFO</strong>: se venden primero los títulos comprados antes. El valor de
        transmisión es el importe neto que recibes, ya descontadas las comisiones.
      </Alert>

      <fieldset className="fieldset">
        <legend>Qué vendes</legend>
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

          <Field.Root error={e.instrument_id}>
            <Field.Label>Activo</Field.Label>
            <Field.Select name="instrument_id" value={instrument} onChange={(ev) => setInstrument(ev.target.value)}>
              <option value="">Elige un activo…</option>
              {options.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.ticker}
                  {i.name ? ` · ${i.name}` : ''} ({num(available(String(i.id)))} títulos)
                </option>
              ))}
            </Field.Select>
            <Field.Hint>Solo aparecen los activos que tenías en esa fecha.</Field.Hint>
            <Field.Error />
          </Field.Root>

          <Field.Root error={e.shares ?? (sharesN !== null && instrument && sharesN > max ? `Solo tenías ${num(max)} títulos.` : null)}>
            <Field.Label>Títulos vendidos</Field.Label>
            <Field.Decimal name="shares" value={shares} onChange={(ev) => setShares(ev.target.value)} placeholder="5…" />
            <Field.Hint>
              {instrument ? (
                <>
                  Disponibles: {num(max)}.{' '}
                  <button type="button" className="hint-action" onClick={() => setShares(toInput(max))}>
                    Vender todo
                  </button>
                </>
              ) : (
                'Elige primero el activo.'
              )}
            </Field.Hint>
            <Field.Error />
          </Field.Root>
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend>Precio e importes</legend>
        <div className="form-grid">
          <Field.Root error={e.price}>
            <Field.Label>Precio por título (USD)</Field.Label>
            <Field.Decimal name="price" value={price} onChange={(ev) => setPrice(ev.target.value)} placeholder="450,00…" />
            <Field.Error />
          </Field.Root>
          <Field.Root error={e.fx_rate}>
            <Field.Label>Cambio USD-EUR</Field.Label>
            <Field.Decimal name="fx_rate" value={fx} onChange={(ev) => setFx(ev.target.value)} placeholder="0,9214…" />
            <Field.Hint>Euros por 1 dólar. Si cotiza en euros, escribe 1.</Field.Hint>
            <Field.Error />
          </Field.Root>
          <Field.Root error={e.amount_eur}>
            <Field.Label>Importe bruto (€)</Field.Label>
            <Field.Decimal
              name="amount_eur"
              value={amount}
              onChange={(ev) => setAmount(ev.target.value)}
              placeholder={computedAmount !== null ? toInput(computedAmount.toFixed(2)) : '2.073,15…'}
            />
            <Field.Hint>
              Antes de comisiones.
              {computedAmount !== null ? ` Calculado: ${eur(computedAmount)}; se usa si lo dejas vacío.` : ''}
            </Field.Hint>
            <Field.Error />
          </Field.Root>
          <Field.Root error={e.total_eur}>
            <Field.Label>Importe neto recibido (€)</Field.Label>
            <Field.Decimal
              name="total_eur"
              value={total}
              onChange={(ev) => setTotal(ev.target.value)}
              placeholder={amountN !== null ? toInput(amountN.toFixed(2)) : '2.068,15…'}
            />
            <Field.Hint>Lo que entra en tu cuenta, ya descontadas comisiones. Vacío = sin comisiones.</Field.Hint>
            <Field.Error />
          </Field.Root>
        </div>
      </fieldset>

      <dl className="form-summary" aria-live="polite">
        <div>
          <dt>Comisiones</dt>
          <dd>{fees !== null ? eur(fees) : '—'}</dd>
        </div>
        <div>
          <dt>Valor de transmisión</dt>
          <dd>{totalN !== null ? eur(totalN) : '—'}</dd>
        </div>
      </dl>

      <Field.Root>
        <Field.Label optional="opcional">Número de orden</Field.Label>
        <Field.Input
          name="order_number"
          defaultValue={initial?.order_number ?? ''}
          maxLength={64}
          spellCheck={false}
          className="input mono"
          placeholder="0123456789…"
          translate="no"
        />
        <Field.Hint>El que da tu bróker, para localizar la operación en su extracto.</Field.Hint>
      </Field.Root>

      <Field.Root>
        <Field.Label optional="opcional">Notas</Field.Label>
        <Field.Textarea name="notes" defaultValue={initial?.notes ?? ''} maxLength={1000} placeholder="Bróker, motivo…" />
      </Field.Root>
    </FormShell>
  )
}
