import { useFlash } from '../../flash/useFlash.ts'
import { WIFI_UPDATE_VERSION } from '../../flash/wifiUpdate.ts'
import { mediaBudget } from '../../flashLayout.ts'
import { SCREEN, SCREEN_ID } from '../../screens.ts'
import Footer from '../Footer.tsx'
import Header from '../Header.tsx'
import SerialPanel from '../SerialPanel.tsx'
import UpdatePanel from './UpdatePanel.tsx'
import './update.css'

/**
 * The Update page: new firmware for a screen, over its own Wi-Fi (the website also has USB). The one
 * place screens are updated.
 */
export default function UpdatePage() {
  const flash = useFlash({
    screen: SCREEN,
    budget: mediaBudget(SCREEN_ID),
    source: async () => {
      throw new Error('Nothing to send from this page.')
    },
    identity: () => null,
  })

  return (
    <div className="page">
      <Header page="update" />
      <main className="page-main update-page">
        <UpdatePanel flash={flash} />

        <section className="panel update-panel" aria-labelledby="update-know-heading">
          <h2 id="update-know-heading">Good to know</h2>
          <ul className="update-list">
            <li>Updating keeps what your screen shows: your picture, sign or game stays on it.</li>
            <li>
              Your screen only takes updates made by Kybernetics, and never goes back to an older version.
            </li>
            <li>
              Screens with firmware older than {WIFI_UPDATE_VERSION} update once on the Kybernetics website with a USB cable first. After
              that, Wi-Fi works every time.
            </li>
            <li>The update comes with this app, so it works on your screen’s own Wi-Fi, which has no internet.</li>
          </ul>
        </section>

        {flash.connected ? (
          <SerialPanel
            log={flash.log}
            expected={null}
            monitoring={flash.monitoring}
          />
        ) : null}
      </main>
      <Footer />
    </div>
  )
}
