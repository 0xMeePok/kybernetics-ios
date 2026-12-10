import AppLogPanel from '../AppLogPanel.tsx'
import Footer from '../Footer.tsx'
import Header from '../Header.tsx'
import ScreenWifiConnect from '../ScreenWifiConnect.tsx'
import SerialPanel from '../SerialPanel.tsx'
import { useFlash } from '../../flash/useFlash.ts'
import { mediaBudget } from '../../flashLayout.ts'
import { SCREEN, SCREEN_ID } from '../../screens.ts'
import './app-pages.css'

const NOTHING = async (): Promise<never> => {
  throw new Error('Nothing to send from this page.')
}

/** link → logs: the screen's own log (GET /log, while connected) and this app's log. */
export default function LogsPage() {
  const flash = useFlash({ screen: SCREEN, budget: mediaBudget(SCREEN_ID), source: NOTHING, identity: () => null })
  return (
    <div className="page">
      <Header page="logs" />
      <main className="page-main">
        <div className="app-stack">
          <section className="panel">
            <ScreenWifiConnect />
          </section>
          <SerialPanel log={flash.log} expected={flash.expected} monitoring={flash.monitoring} />
          <AppLogPanel />
        </div>
      </main>
      <Footer />
    </div>
  )
}
