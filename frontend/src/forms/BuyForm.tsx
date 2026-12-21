import { useState } from 'react'
import { Field } from '../components/Field'
import { keys, useOptionalData } from '../lib/data'
import { eur, round2, toInput, todayIso } from '../lib/format'
import { isValidIsin } from '../lib/isin'
import type { Buy, Instrument, Kind } from '../lib/types'
import { FormShell, n, tradeAmount, useBackTo, useOperationForm } from './kit'

/** Stock and ETF purchases share every field; ETFs add the ISIN. */
export function BuyForm({ kind, initial }: { kind: Kind; initial?: Buy }) {
  const backTo = useBackTo('compras')
  const instruments = useOptionalData<Instrument[]>(keys.instruments) ?? []
  const sameKind = instruments.filter((i) => i.kind === kind)

  const [ticker, setTicker] = useState(initial?.instrument.ticker ?? '')
  const [isin, setIsin] = useState(initial?.instrument.isin ?? '')
  const [shares, setShares] = useState(toInput(initial?.shares))
  const [price, setPrice] = useState(toInput(initial?.price))
  const [fx, setFx] = useState(toInput(initial?.fx_rate))
  const [amount, setAmount] = useState(toInput(initial?.amount_eur))
  const [total, setTotal] = useState(toInput(initial?.total_eur))

  // Derived during render: no effects needed for the live hints.
  const known = instruments.find((i) => i.ticker === ticker.trim().toUpperCase())
  const sharesN = n(shares)
  const priceN = n(price)
  const fxN = n(fx)
  const computedAmount = tradeAmount(sharesN, priceN, fxN)
  const amountN = n(amount) ?? computedAmount
  const totalN = n(total) ?? amountN
  const fees = amountN !== null && totalN !== null ? round2(totalN - amountN) : null
  const isinOk = isin.trim() === '' || isValidIsin(isin)

  const { formRef, state, action, pending } = useOperationForm({
    method: initial ? 'PUT' : 'POST',
    path: initial ? `/api/portfolio/buys/${initial.id}` : '/api/portfolio/buys',
    success: initial ? 'Compra actualizada' : 'Compra registrada',
    backTo,
    build: (r) => {
      const isinValue = r.text('isin').toUpperCase().replace(/\s/g, '')
      if (kind === 'ETF' && !isinValue) r.fail('isin', 'Los ETFs necesitan el ISIN.')
      else if (isinValue && !isValidIsin(isinValue)) r.fail('isin', 'El ISIN no es válido: revisa los 12 caracteres.')
      // Read from the submitted form, not from render state, so the fallback is always current.
      const amountValue = r.decimal('amount_eur', {
        fallback: tradeAmount(n(r.text('shares')), n(r.text('price')), n(r.text('fx_rate'))),
      })
      const totalValue = r.decimal('total_eur', { fallback: n(amountValue) })
      if (Number(totalValue) < Number(amountValue)) {
        r.fail('total_eur', 'El total con comisiones no puede ser menor que el importe de la operación.')
      }
      return {
        kind,
        ticker: r.required('ticker').toUpperCase(),
        isin: isinValue || null,
        name: r.text('name') || null,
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
      submitLabel={initial ? 'Guardar Cambios' : 'Registrar Compra'}
      backTo={backTo}
    >
      <fieldset className="fieldset">
        <legend>{kind === 'ETF' ? 'ETF' : 'Acción'}</legend>
        <div className="form-grid">
          <Field.Root error={e.ticker}>
            <Field.Label>Ticker</Field.Label>
            <Field.Input
              name="ticker"
              value={ticker}
              onChange={(ev) => setTicker(ev.target.value.toUpperCase())}
              list="tickers"
              placeholder={kind === 'ETF' ? 'IWDA…' : 'MSFT…'}
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={16}
              translate="no"
            />
            <datalist id="tickers">
              {sameKind.map((i) => (
                <option key={i.id} value={i.ticker}>
                  {i.name ?? ''}
                </option>
              ))}
            </datalist>
            <Field.Hint>
              {known ? `Ya en tu cartera${known.name ? `: ${known.name}` : ''}.` : 'Símbolo de cotización.'}
            </Field.Hint>
            <Field.Error />
          </Field.Root>

          {kind === 'ETF' ? (
            <Field.Root error={e.isin ?? (!isinOk ? 'El ISIN no es válido: revisa los 12 caracteres.' : null)}>
              <Field.Label>ISIN</Field.Label>
              <Field.Input
                name="isin"
                value={isin}
                onChange={(ev) => setIsin(ev.target.value.toUpperCase())}
                placeholder="IE00B4L5Y983…"
                maxLength={12}
                spellCheck={false}
                autoCapitalize="characters"
                className="input mono"
                translate="no"
              />
              <Field.Hint>12 caracteres. Las dos primeras letras indican el país del fondo.</Field.Hint>
              <Field.Error />
            </Field.Root>
          ) : null}

          <Field.Root>
            <Field.Label optional="opcional">Nombre</Field.Label>
            <Field.Input
              name="name"
              defaultValue={initial?.instrument.name ?? ''}
              placeholder={kind === 'ETF' ? 'iShares Core MSCI World…' : 'Microsoft…'}
              maxLength={120}
            />
            <Field.Hint>Solo para reconocerlo mejor en las listas.</Field.Hint>
          </Field.Root>

          <Field.Root error={e.trade_date}>
            <Field.Label>Fecha de compra</Field.Label>
            <Field.Input name="trade_date" type="date" max={todayIso()} defaultValue={initial?.trade_date ?? todayIso()} />
            <Field.Error />
          </Field.Root>
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend>Operación</legend>
        <div className="form-grid">
          <Field.Root error={e.shares}>
            <Field.Label>Títulos</Field.Label>
            <Field.Decimal name="shares" value={shares} onChange={(ev) => setShares(ev.target.value)} placeholder="10…" />
            <Field.Hint>Admite fracciones: 0,5.</Field.Hint>
            <Field.Error />
          </Field.Root>

          <Field.Root error={e.price}>
            <Field.Label>Precio por título (USD)</Field.Label>
            <Field.Decimal name="price" value={price} onChange={(ev) => setPrice(ev.target.value)} placeholder="415,20…" />
            <Field.Error />
          </Field.Root>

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
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend>Importes en euros</legend>
        <div className="form-grid">
          <Field.Root error={e.amount_eur}>
            <Field.Label>Importe de la operación (€)</Field.Label>
            <Field.Decimal
              name="amount_eur"
              value={amount}
              onChange={(ev) => setAmount(ev.target.value)}
              placeholder={computedAmount !== null ? toInput(computedAmount.toFixed(2)) : '3.825,40…'}
            />
            <Field.Hint>
              Antes de comisiones.
              {computedAmount !== null ? ` Calculado: ${eur(computedAmount)}; se usa si lo dejas vacío.` : ''}
            </Field.Hint>
            <Field.Error />
          </Field.Root>

          <Field.Root error={e.total_eur}>
            <Field.Label>Importe total (€)</Field.Label>
            <Field.Decimal
              name="total_eur"
              value={total}
              onChange={(ev) => setTotal(ev.target.value)}
              placeholder={amountN !== null ? toInput(amountN.toFixed(2)) : '3.830,40…'}
            />
            <Field.Hint>Con comisiones: lo que te cargó el bróker. Vacío = sin comisiones.</Field.Hint>
            <Field.Error />
          </Field.Root>
        </div>
      </fieldset>

      <dl className="form-summary" aria-live="polite">
        <div>
          <dt>Comisiones</dt>
          <dd className={fees !== null && fees < 0 ? 'neg' : undefined}>{fees !== null ? eur(fees) : '—'}</dd>
        </div>
        <div>
          <dt>Coste por título</dt>
          <dd>{totalN !== null && sharesN ? eur(totalN / sharesN) : '—'}</dd>
        </div>
        <div>
          <dt>Valor de adquisición</dt>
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
