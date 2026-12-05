import AppLogPanel from '../AppLogPanel.tsx'
import Footer from '../Footer.tsx'
import Header from '../Header.tsx'
import SerialPanel from '../SerialPanel.tsx'
import { useFlash } from '../../flash/useFlash.ts'
import { mediaBudget } from '../../flashLayout.ts'
import { SCREEN, SCREEN_ID } from '../../screens.ts'
import './app-pages.css'

const NOTHING = async (): Promise<never> => {
  throw new Error('Nothing to send from this page.')
}

/** link → logs: the screen's own log (GET /log) and this app's log, side by side. */
export default function LogsPage() {
  const flash = useFlash({ screen: SCREEN, budget: mediaBudget(SCREEN_ID), source: NOTHING, identity: () => null })
  return (
    <div className="page">
      <Header page="logs" />
      <main className="page-main">
        <div className="app-stack">
          <SerialPanel
            log={flash.log}
            expected={flash.expected}
            knownUrl={flash.device?.url ?? null}
            wifiLog={flash.wifiLog}
            lastHeard={flash.lastHeard}
            onStart={flash.startWifiLog}
            onStop={flash.stopWifiLog}
            onClear={flash.clearLog}
            onUseScreen={(url, localUrl) => flash.useScreen(url, localUrl)}
          />
          <AppLogPanel />
        </div>
      </main>
      <Footer />
    </div>
  )
}
