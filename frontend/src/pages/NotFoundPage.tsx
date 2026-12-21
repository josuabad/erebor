import { IconMountain } from '../components/icons'
import { Empty, Page } from '../components/ui'
import { Link } from '../lib/router'

export function NotFoundPage() {
  return (
    <Page>
      <div className="card">
        <Empty icon={<IconMountain />} title="Este túnel no lleva a ninguna parte">
          <p>La página que buscas no existe o se ha movido.</p>
          <Link href="/" transition="nav-back" className="btn btn-secondary">
            Volver al Inicio
          </Link>
        </Empty>
      </div>
    </Page>
  )
}
