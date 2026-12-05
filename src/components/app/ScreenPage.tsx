import DiscoveryPanel from '../DiscoveryPanel.tsx'
import { ScreenConnect } from '../FlashPanel.tsx'
import Footer from '../Footer.tsx'
import Header from '../Header.tsx'
import { readKnownDevice } from '../../flash/deviceStore.ts'
import { forgetSavedScreen, useScreens } from '../../flash/screens.ts'
import { busy as flashBusy, useFlash } from '../../flash/useFlash.ts'
import { mediaBudget } from '../../flashLayout.ts'
import { useDiscovery } from '../../native/discovery.ts'
import { SCREEN, SCREEN_ID } from '../../screens.ts'
import './app-pages.css'

const NOTHING = async (): Promise<never> => {
  throw new Error('Nothing to send from this page.')
}

/**
 * link → screen: finding the screen on the Wi-Fi (Bonjour, or by name or address, checked with
 * GET /info) and the screens this app has used, for sending to several at once.
 */
export default function ScreenPage() {
  const flash = useFlash({ screen: SCREEN, budget: mediaBudget(SCREEN_ID), source: NOTHING, identity: () => null, readsLog: false })
  const discovery = useDiscovery(true)
  const { screens } = useScreens()
  const current = flash.device?.url ?? null
  return (
    <div className="page">
      <Header page="screen" />
      <main className="page-main">
        <div className="app-stack">
          <ScreenConnect
            device={flash.device}
            info={flash.info}
            connect={flash.connect}
            disabled={flashBusy(flash.state)}
            onConnect={flash.connectScreen}
            onCheck={flash.checkScreen}
            onForget={flash.forgetScreen}
          />
          <DiscoveryPanel
            status={discovery.status}
            problem={discovery.problem}
            screens={discovery.screens}
            ignored={discovery.ignored}
            knownUrl={current}
            onSearch={() => void discovery.start()}
            onStop={() => void discovery.stop()}
            onUse={(url, localUrl, info) => flash.useScreen(url, localUrl, info)}
          />
          {screens.length ? (
            <section className="panel" aria-label="Screens you've used">
              <h2>Screens you've used</h2>
              <p className="helper">Tick more than one under “Send to” on any page to send to all of them over Wi-Fi.</p>
              <ul className="saved-screens">
                {screens.map((screen) => (
                  <li key={screen.url} className="saved-screens__item">
                    <div>
                      <strong>{screen.name}</strong> · <code>{screen.url}</code>
                    </div>
                    <div className="app-actions">
                      {screen.url === current ? (
                        <span className="helper">Sends go here, and its log is read.</span>
                      ) : (
                        <button type="button" className="button button-file button-small" onClick={() => flash.useScreen(screen.url, screen.localUrl)}>
                          Use this screen
                        </button>
                      )}
                      {screen.url === current ? null : (
                        <button type="button" className="button button-file button-small" onClick={() => forgetSavedScreen(screen.url)}>
                          Forget
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {readKnownDevice() ? null : <p className="helper">Pick one to send to, or connect to a new one above.</p>}
            </section>
          ) : null}
        </div>
      </main>
      <Footer />
    </div>
  )
}
