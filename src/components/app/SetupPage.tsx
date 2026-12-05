import Footer from '../Footer.tsx'
import Header from '../Header.tsx'
import SetupPanel from '../SetupPanel.tsx'
import { useSetup } from '../../flash/setup.ts'
import { useFlash } from '../../flash/useFlash.ts'
import { mediaBudget } from '../../flashLayout.ts'
import { navigate } from '../../route.ts'
import { SCREEN, SCREEN_ID } from '../../screens.ts'
import './app-pages.css'

const NOTHING = async (): Promise<never> => {
  throw new Error('Nothing to send from this page.')
}

/** link → setup: a screen's Wi-Fi, set from its ESPER-XXXXXX hotspot. */
export default function SetupPage() {
  const flash = useFlash({ screen: SCREEN, budget: mediaBudget(SCREEN_ID), source: NOTHING, identity: () => null, readsLog: false })
  const setup = useSetup((url, localUrl) => flash.useScreen(url, localUrl))
  return (
    <div className="page">
      <Header page="setup" />
      <main className="page-main">
        <div className="app-stack">
          <SetupPanel
            setup={setup}
            onCheckScreen={() => {
              flash.checkScreen()
              navigate('screen')
            }}
          />
        </div>
      </main>
      <Footer />
    </div>
  )
}
