import { useState } from 'react'
import { Field } from '../components/Field'
import { keys, useOptionalData } from '../lib/data'
import { eur, priceInEur, round2, toInput, todayIso } from '../lib/format'
import { isValidIsin } from '../lib/isin'
import type { Buy, Instrument } from '../lib/types'
import { FormShell, n, OrderNumberField, tradeAmount, useBackTo, useOperationForm } from './kit'

const MARKETS = ['Xetra', 'Euronext Ámsterdam', 'Euronext París', 'Borsa Italiana', 'BME', 'London Stock Exchange', 'Tradegate']

/** ETF purchases: same fields and order as the broker's statement. Prices are in euros, so there is no exchange rate. */
export function EtfBuyForm({ initial }: { initial?: Buy }) {
  const backTo = useBackTo('compras')
  const instruments = useOptionalData<Instrument[]>(keys.instruments) ?? []
  const etfs = instruments.filter((i) => i.kind === 'ETF')

  const [ticker, setTicker] = useState(initial?.instrument.ticker ?? '')
  // null = untouched: shows what is already known about the ticker.
  const [typedName, setName] = useState<string | null>(initial?.instrument.name ?? null)
  const [typedIsin, setIsin] = useState<string | null>(initial?.instrument.isin ?? null)
  const [shares, setShares] = useState(toInput(initial?.shares))
  const [price, setPrice] = useState(initial ? toInput(priceInEur(initial)) : '')
  const [amount, setAmount] = useState(toInput(initial?.amount_eur))
  const [total, setTotal] = useState(toInput(initial?.total_eur))

  const known = etfs.find((i) => i.ticker === ticker.trim().toUpperCase())
  const name = typedName ?? known?.name ?? ''
  const isin = typedIsin ?? known?.isin ?? ''
  const sharesN = n(shares)
  const computedAmount = tradeAmount(sharesN, n(price), 1)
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
      // Checked in the order of the form: the first error gets the focus.
      const trade_date = r.required('trade_date')
      const sharesValue = r.decimal('shares', { positive: true })
      const nameValue = r.required('name')
      const isinValue = r.required('isin', 'Los ETFs necesitan el ISIN.').toUpperCase().replace(/\s/g, '')
      if (isinValue && !isValidIsin(isinValue)) r.fail('isin', 'El ISIN no es válido: revisa los 12 caracteres.')
      const tickerValue = r.required('ticker').toUpperCase()
      const market = r.required('market')
      const priceValue = r.decimal('price')
      const amountValue = r.decimal('amount_eur', {
        fallback: tradeAmount(n(r.text('shares')), n(r.text('price')), 1),
      })
      const totalValue = r.decimal('total_eur', { fallback: n(amountValue) })
      if (Number(totalValue) < Number(amountValue)) {
        r.fail('total_eur', 'El importe total no puede ser menor que el importe de la operación.')
      }
      return {
        kind: 'ETF',
        ticker: tickerValue,
        isin: isinValue,
        name: nameValue,
        market,
        trade_date,
        shares: sharesValue,
        price: priceValue,
        fx_rate: '1',
        amount_eur: amountValue,
        total_eur: totalValue,
        order_number: r.required('order_number'),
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
        <legend>ETF</legend>
        <div className="form-grid">
          <Field.Root error={e.trade_date}>
            <Field.Label>Fecha</Field.Label>
            <Field.Input name="trade_date" type="date" max={todayIso()} defaultValue={initial?.trade_date ?? todayIso()} />
            <Field.Error />
          </Field.Root>

          <Field.Root error={e.shares}>
            <Field.Label>Títulos</Field.Label>
            <Field.Decimal name="shares" value={shares} onChange={(ev) => setShares(ev.target.value)} placeholder="10…" />
            <Field.Hint>Admite fracciones: 0,5.</Field.Hint>
            <Field.Error />
          </Field.Root>

          <Field.Root error={e.name}>
            <Field.Label>Valor</Field.Label>
            <Field.Input
              name="name"
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              placeholder="iShares Core MSCI World…"
              maxLength={120}
            />
            <Field.Hint>El nombre del ETF, como aparece en tu bróker.</Field.Hint>
            <Field.Error />
          </Field.Root>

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

          <Field.Root error={e.ticker}>
            <Field.Label>Ticker symbol</Field.Label>
            <Field.Input
              name="ticker"
              value={ticker}
              onChange={(ev) => setTicker(ev.target.value.toUpperCase())}
              list="tickers"
              placeholder="IWDA…"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={16}
              translate="no"
            />
            <datalist id="tickers">
              {etfs.map((i) => (
                <option key={i.id} value={i.ticker}>
                  {i.name ?? ''}
                </option>
              ))}
            </datalist>
            <Field.Hint>{known ? 'Ya en tu cartera.' : 'Símbolo de cotización.'}</Field.Hint>
            <Field.Error />
          </Field.Root>

          <Field.Root error={e.market}>
            <Field.Label>Mercado</Field.Label>
            <Field.Input
              name="market"
              defaultValue={initial?.market ?? ''}
              list="markets"
              placeholder="Xetra…"
              maxLength={60}
              translate="no"
            />
            <datalist id="markets">
              {MARKETS.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <Field.Hint>La bolsa en la que lo compraste.</Field.Hint>
            <Field.Error />
          </Field.Root>
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend>Precio e importes en euros</legend>
        <div className="form-grid">
          <Field.Root error={e.price}>
            <Field.Label>Precio por título (€)</Field.Label>
            <Field.Decimal name="price" value={price} onChange={(ev) => setPrice(ev.target.value)} placeholder="102,35…" />
            <Field.Error />
          </Field.Root>

          <Field.Root error={e.amount_eur}>
            <Field.Label>Importe de la operación (€)</Field.Label>
            <Field.Decimal
              name="amount_eur"
              value={amount}
              onChange={(ev) => setAmount(ev.target.value)}
              placeholder={computedAmount !== null ? toInput(computedAmount.toFixed(2)) : '1.023,50…'}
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
              placeholder={amountN !== null ? toInput(amountN.toFixed(2)) : '1.026,50…'}
            />
            <Field.Hint>Con comisiones: lo que te cargó el bróker. Vacío = sin comisiones.</Field.Hint>
            <Field.Error />
          </Field.Root>
        </div>
      </fieldset>

      <dl className="form-summary" aria-live="polite">
        <div>
          <dt>Comisión (total − operación)</dt>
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

      <OrderNumberField initial={initial?.order_number} required error={e.order_number} />

      <Field.Root>
        <Field.Label optional="opcional">Notas</Field.Label>
        <Field.Textarea name="notes" defaultValue={initial?.notes ?? ''} maxLength={1000} placeholder="Bróker, motivo…" />
      </Field.Root>
    </FormShell>
  )
}
