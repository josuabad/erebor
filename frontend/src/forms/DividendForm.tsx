import { useState } from 'react'
import { Field } from '../components/Field'
import { Alert } from '../components/ui'
import { keys, useData, useOptionalData } from '../lib/data'
import { eur, num, pct, round2, toInput, todayIso } from '../lib/format'
import type { Dividend, Instrument } from '../lib/types'
import { FormShell, n, useBackTo, useOperationForm } from './kit'

const SPAIN_RATE = 0.19

export function DividendForm({ initial, instrumentId }: { initial?: Dividend; instrumentId?: string | null }) {
  const backTo = useBackTo('dividendos')
  const instruments = useData<Instrument[]>(keys.instruments)

  const [instrument, setInstrument] = useState(String(initial?.instrument.id ?? instrumentId ?? ''))
  const [payDate, setPayDate] = useState(initial?.pay_date ?? todayIso())
  const [shares, setShares] = useState(toInput(initial?.shares))
  const [gross, setGross] = useState(toInput(initial?.gross_eur))
  const [origin, setOrigin] = useState(toInput(initial?.withholding_origin_eur))
  const [dest, setDest] = useState(toInput(initial?.withholding_dest_eur))
  const [net, setNet] = useState(toInput(initial?.net_eur))

  const holdings = useOptionalData<Record<string, string>>(payDate ? keys.holdings(payDate) : null) ?? {}
  const held = instrument ? holdings[instrument] : undefined
  const selected = instruments.find((i) => String(i.id) === instrument)
  const treaty = selected ? Number(selected.treaty_rate) : 0.15

  const grossN = n(gross)
  const originN = n(origin) ?? 0
  const destN = n(dest) ?? 0
  const computedNet = grossN !== null ? round2(grossN - originN - destN) : null
  const netN = n(net)
  const mismatch = netN !== null && computedNet !== null && Math.abs(netN - computedNet) > 0.02

  const { formRef, state, action, pending } = useOperationForm({
    method: initial ? 'PUT' : 'POST',
    path: initial ? `/api/portfolio/dividends/${initial.id}` : '/api/portfolio/dividends',
    success: initial ? 'Dividendo actualizado' : 'Dividendo registrado',
    backTo,
    build: (r) => {
      const grossValue = r.decimal('gross_eur', { positive: true })
      const originValue = r.decimal('withholding_origin_eur', { fallback: 0 })
      const destValue = r.decimal('withholding_dest_eur', { fallback: 0 })
      const netValue = r.decimal('net_eur', {
        fallback: round2(Number(grossValue) - Number(originValue) - Number(destValue)),
      })
      if (Number(netValue) > Number(grossValue)) r.fail('net_eur', 'El neto no puede superar al bruto.')
      const instrumentValue = r.required('instrument_id', 'Elige de qué activo es el dividendo.')
      // Empty shares: use what was held on the payment date.
      const heldThen = holdings[instrumentValue]
      const sharesValue = !r.text('shares') && heldThen ? heldThen : r.decimal('shares', { positive: true })
      return {
        instrument_id: Number(instrumentValue),
        pay_date: r.required('pay_date'),
        shares: sharesValue,
        gross_eur: grossValue,
        net_eur: netValue,
        withholding_origin_eur: originValue,
        withholding_dest_eur: destValue,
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
      submitLabel={initial ? 'Guardar Cambios' : 'Registrar Dividendo'}
      backTo={backTo}
    >
      <fieldset className="fieldset">
        <legend>Cobro</legend>
        <div className="form-grid">
          <Field.Root error={e.instrument_id}>
            <Field.Label>Activo</Field.Label>
            <Field.Select name="instrument_id" value={instrument} onChange={(ev) => setInstrument(ev.target.value)}>
              <option value="">Elige un activo…</option>
              {instruments.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.ticker}
                  {i.name ? ` · ${i.name}` : ''}
                </option>
              ))}
            </Field.Select>
            <Field.Error />
          </Field.Root>
          <Field.Root error={e.pay_date}>
            <Field.Label>Fecha de cobro</Field.Label>
            <Field.Input name="pay_date" type="date" max={todayIso()} value={payDate} onChange={(ev) => setPayDate(ev.target.value)} />
            <Field.Error />
          </Field.Root>
          <Field.Root error={e.shares}>
            <Field.Label>Títulos</Field.Label>
            <Field.Decimal
              name="shares"
              value={shares}
              onChange={(ev) => setShares(ev.target.value)}
              placeholder={held ? toInput(held) : '10…'}
            />
            <Field.Hint>
              {held ? `Tenías ${num(held)} títulos ese día; se usa si lo dejas vacío.` : 'Títulos que generaron el dividendo.'}
            </Field.Hint>
            <Field.Error />
          </Field.Root>
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend>Importes en euros</legend>
        <div className="form-grid">
          <Field.Root error={e.gross_eur}>
            <Field.Label>Importe bruto (€)</Field.Label>
            <Field.Decimal name="gross_eur" value={gross} onChange={(ev) => setGross(ev.target.value)} placeholder="12,50…" />
            <Field.Hint>Antes de cualquier retención.</Field.Hint>
            <Field.Error />
          </Field.Root>
          <Field.Root error={e.withholding_origin_eur}>
            <Field.Label>Retención en origen (€)</Field.Label>
            <Field.Decimal name="withholding_origin_eur" value={origin} onChange={(ev) => setOrigin(ev.target.value)} placeholder="1,88…" />
            <Field.Hint>
              La que aplica el país del activo.
              {selected?.country === 'IE' ? ' Los ETFs domiciliados en Irlanda no suelen tenerla: deja 0.' : null}
              {grossN !== null && selected && selected.country !== 'IE' ? (
                <>
                  {' '}
                  <button type="button" className="hint-action" onClick={() => setOrigin(toInput((grossN * treaty).toFixed(2)))}>
                    Aplicar {pct(treaty)} ({selected.country}): {eur(grossN * treaty)}
                  </button>
                </>
              ) : null}
            </Field.Hint>
            <Field.Error />
          </Field.Root>
          <Field.Root error={e.withholding_dest_eur}>
            <Field.Label>Retención en España (€)</Field.Label>
            <Field.Decimal name="withholding_dest_eur" value={dest} onChange={(ev) => setDest(ev.target.value)} placeholder="2,02…" />
            <Field.Hint>
              La del 19 % que aplica tu bróker español (0 si es extranjero).
              {grossN !== null ? (
                <>
                  {' '}
                  <button type="button" className="hint-action" onClick={() => setDest(toInput((grossN * SPAIN_RATE).toFixed(2)))}>
                    Aplicar 19 %: {eur(grossN * SPAIN_RATE)}
                  </button>
                </>
              ) : null}
            </Field.Hint>
            <Field.Error />
          </Field.Root>
          <Field.Root error={e.net_eur}>
            <Field.Label>Importe neto (€)</Field.Label>
            <Field.Decimal
              name="net_eur"
              value={net}
              onChange={(ev) => setNet(ev.target.value)}
              placeholder={computedNet !== null ? toInput(computedNet.toFixed(2)) : '8,60…'}
            />
            <Field.Hint>
              Lo que llega a tu cuenta.
              {computedNet !== null ? ` Calculado: ${eur(computedNet)}; se usa si lo dejas vacío.` : ''}
            </Field.Hint>
            <Field.Error />
          </Field.Root>
        </div>
      </fieldset>

      {mismatch ? (
        <Alert>
          El neto no cuadra con bruto − retenciones ({eur(computedNet)}). Puede deberse a otras comisiones del bróker; si es
          así, puedes guardarlo igualmente.
        </Alert>
      ) : null}

      <Field.Root>
        <Field.Label optional="opcional">Notas</Field.Label>
        <Field.Textarea name="notes" defaultValue={initial?.notes ?? ''} maxLength={1000} placeholder="Dividendo trimestral…" />
      </Field.Root>
    </FormShell>
  )
}
