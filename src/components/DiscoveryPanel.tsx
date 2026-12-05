import type { FoundScreen, DiscoveryStatus } from '../native/discovery.ts'
import { ON_ANDROID } from '../native/android.ts'
import type { ScreenInfo } from '../flash/wifi.ts'

type Props = {
  status: DiscoveryStatus
  problem: string | null
  screens: FoundScreen[]
  ignored: string[]
  knownUrl: string | null
  onSearch: () => void
  onStop: () => void
  onUse: (url: string, localUrl: string | null, info?: ScreenInfo) => void
}

const STATUS: Record<DiscoveryStatus, string> = {
  unavailable: 'Bonjour discovery only works in the app.',
  off: 'Not looking right now.',
  starting: 'Starting…',
  on: 'Looking for screens on this network (Bonjour, _http._tcp)…',
  failed: 'Couldn’t start looking.',
}

/** Screens found with Bonjour/mDNS, each checked with GET /info. */
export default function DiscoveryPanel({ status, problem, screens, ignored, knownUrl, onSearch, onStop, onUse }: Props) {
  return (
    <section className="panel discovery" aria-label="Screens on this network">
      <h2>Screens on this network</h2>
      <p className="helper" aria-live="polite">
        {STATUS[status]}
      </p>
      {problem ? <p className="board-error">{problem}</p> : null}
      {screens.length ? (
        <ul className="discovery__list">
          {screens.map((screen) => (
            <li key={screen.key} className="discovery__item">
              <div>
                <strong>{screen.name}</strong> · <code>{screen.host}</code> · {screen.addresses.join(', ')}
                {screen.port !== 80 ? ` port ${screen.port}` : ''}
              </div>
              {screen.check.status === 'checking' ? <div className="helper">Checking GET /info…</div> : null}
              {screen.check.status === 'failed' ? <div className="board-error">Didn’t answer GET /info: {screen.check.reason}</div> : null}
              {screen.check.status === 'ok' ? (
                <div className="helper">
                  ✓ {screen.check.info.firmware} {screen.check.info.version},{' '}
                  {screen.check.info.screen ? `${screen.check.info.screen.width}×${screen.check.info.screen.height}` : 'unknown size'}
                </div>
              ) : null}
              {knownUrl === screen.url || knownUrl === screen.localUrl ? (
                <div className="helper">Wi-Fi sends go to this screen.</div>
              ) : (
                <button
                  type="button"
                  className="button button-file button-small"
                  disabled={screen.check.status !== 'ok'}
                  onClick={() => onUse(screen.url, screen.localUrl, screen.check.status === 'ok' ? screen.check.info : undefined)}
                >
                  Use this screen
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : status === 'on' ? (
        <p className="helper">None found yet. A screen on the same Wi-Fi shows up within a few seconds.</p>
      ) : null}
      {ignored.length ? (
        <p className="helper">
          Not screens (also on _http._tcp): {ignored.join(', ')}
        </p>
      ) : null}
      {status !== 'unavailable' && !screens.length ? (
        <p className="helper">
          Nothing found? Some networks and emulators block Bonjour: type the screen’s address below instead.
          {ON_ANDROID ? ' In the Android emulator, the mock screen on your Mac is 10.0.2.2.' : ''}
        </p>
      ) : null}
      <div className="app-actions">
        {status === 'on' || status === 'starting' ? (
          <button type="button" className="button button-file button-small" onClick={onStop}>
            Stop looking
          </button>
        ) : (
          <button type="button" className="button button-file button-small" onClick={onSearch} disabled={status === 'unavailable'}>
            Search again
          </button>
        )}
      </div>
    </section>
  )
}
