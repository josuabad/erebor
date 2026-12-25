import { Suspense, type ReactNode } from 'react'
import { StockBuyForm } from '../forms/StockBuyForm'
import { DividendForm } from '../forms/DividendForm'
import { EtfBuyForm } from '../forms/EtfBuyForm'
import { SellForm } from '../forms/SellForm'
import { useBackTo } from '../forms/kit'
import { IconBuy, IconCoins, IconLayers, IconSell } from '../components/icons'
import { Page, PageHeader, PageSkeleton, Reveal } from '../components/ui'
import { keys, useData } from '../lib/data'
import { Link, useRouter } from '../lib/router'
import type { Buy, Dividend, LotsToSell, Sell } from '../lib/types'
import { NotFoundPage } from './NotFoundPage'

export type Variant = 'compra-accion' | 'compra-etf' | 'venta' | 'dividendo'

const VARIANTS: Record<Variant, { title: string; text: string; icon: ReactNode }> = {
  'compra-accion': { title: 'Compra de acciones', text: 'Fecha, ticker symbol, títulos, precio y cambio USD-EUR.', icon: <IconBuy /> },
  'compra-etf': { title: 'Compra de ETF', text: 'Fecha, títulos, valor, ISIN, ticker symbol, mercado e importes en euros.', icon: <IconLayers /> },
  venta: { title: 'Venta', text: 'Marca las compras que vendes: EREBOR calcula la comisión y el rendimiento.', icon: <IconSell /> },
  dividendo: { title: 'Dividendo', text: 'Bruto, retención en origen, en España y neto.', icon: <IconCoins /> },
}

const isVariant = (v: string): v is Variant => v in VARIANTS

/** /operaciones/nueva: pick what to register. */
export function NewOperationChooser() {
  const { search } = useRouter().location
  const suffix = search.toString() ? `?${search.toString()}` : ''
  return (
    <Page>
      <PageHeader
        back={{ href: '/operaciones', label: 'Operaciones' }}
        title="Nueva operación"
        subtitle="¿Qué quieres registrar? Copia los datos del extracto de tu bróker."
      />
      <div className="choices">
        {(Object.keys(VARIANTS) as Variant[]).map((v) => (
          <Link key={v} href={`/operaciones/nueva/${v}${suffix}`} transition="nav-forward" className="choice">
            {VARIANTS[v].icon}
            <strong>{VARIANTS[v].title}</strong>
            <span>{VARIANTS[v].text}</span>
          </Link>
        ))}
      </div>
    </Page>
  )
}

/** /operaciones/nueva/:variant */
export function NewOperationPage({ variant }: { variant: string }) {
  const { search } = useRouter().location
  const instrumentId = search.get('activo')
  if (!isVariant(variant)) return <NotFoundPage />
  const meta = VARIANTS[variant]
  return (
    <Page>
      <BackHeader title={meta.title} tab={variant === 'venta' ? 'ventas' : variant === 'dividendo' ? 'dividendos' : 'compras'} />
      <Suspense fallback={<PageSkeleton />}>
        <Reveal>
          <div>
            {variant === 'compra-accion' ? <StockBuyForm /> : null}
            {variant === 'compra-etf' ? <EtfBuyForm /> : null}
            {variant === 'venta' ? <SellForm instrumentId={instrumentId} /> : null}
            {variant === 'dividendo' ? <DividendForm instrumentId={instrumentId} /> : null}
          </div>
        </Reveal>
      </Suspense>
    </Page>
  )
}

function BackHeader({ title, tab }: { title: string; tab: 'compras' | 'ventas' | 'dividendos' }) {
  const backTo = useBackTo(tab)
  return <PageHeader back={{ href: backTo, label: 'Volver' }} eyebrow="Operación" title={title} />
}

/** /operaciones/:tab/:id */
export function EditOperationPage({ tab, id }: { tab: string; id: string }) {
  if (!['compras', 'ventas', 'dividendos'].includes(tab) || !/^\d+$/.test(id)) return <NotFoundPage />
  const t = tab as 'compras' | 'ventas' | 'dividendos'
  const title = t === 'compras' ? 'Editar compra' : t === 'ventas' ? 'Editar venta' : 'Editar dividendo'
  return (
    <Page>
      <BackHeader title={title} tab={t} />
      <Suspense fallback={<PageSkeleton />}>
        <Reveal>
          <div>
            {t === 'compras' ? <EditBuy id={id} /> : null}
            {t === 'ventas' ? <EditSell id={id} /> : null}
            {t === 'dividendos' ? <EditDividend id={id} /> : null}
          </div>
        </Reveal>
      </Suspense>
    </Page>
  )
}

function EditBuy({ id }: { id: string }) {
  const buy = useData<Buy>(keys.buy(id))
  const Form = buy.instrument.kind === 'ETF' ? EtfBuyForm : StockBuyForm
  return <Form key={buy.id} initial={buy} />
}

function EditSell({ id }: { id: string }) {
  const sell = useData<Sell>(keys.sell(id))
  const { lots } = useData<LotsToSell>(keys.lots(sell.instrument.id, sell.trade_date, sell.id))
  return <SellForm key={sell.id} initial={sell} initialLots={lots} />
}

function EditDividend({ id }: { id: string }) {
  const dividend = useData<Dividend>(keys.dividend(id))
  return <DividendForm key={dividend.id} initial={dividend} />
}
