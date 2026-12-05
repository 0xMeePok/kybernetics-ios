import { useId, useState, type FormEvent } from 'react'
import { problemWords, SETUP_ADDRESS, type useSetup } from '../flash/setup.ts'
import { callAndroid } from '../native/android.ts'
import { ON_ANDROID, ON_IOS } from '../native/platform.ts'
import { addAppLog } from '../native/appLog.ts'
import { openWifiSettings } from '../native/files.ts'

type Setup = ReturnType<typeof useSetup>

const OTHER = '\u0000other'

/** Setting up a screen's Wi-Fi from its ESPER-XXXXXX hotspot. */
export default function SetupPanel({ setup, onCheckScreen }: { setup: Setup; onCheckScreen: () => void }) {
  const [network, setNetwork] = useState('')
  const [other, setOther] = useState('')
  const [password, setPassword] = useState('')
  const [reveal, setReveal] = useState(false)
  const addressId = useId()
  const { status, scan, join } = setup
  const networks = scan.phase === 'done' ? scan.networks : []
  const ssid = network === OTHER || !networks.length ? other.trim() : network
  const working = join.phase === 'sending' || join.phase === 'joining'

  function submit(event: FormEvent) {
    event.preventDefault()
    if (ssid && !working) void setup.joinNetwork(ssid, password)
  }

  return (
    <section className="panel setup" aria-label="Wi-Fi setup">
      <h2>Set up a screen’s Wi-Fi</h2>
      <ol className="setup__steps">
        <li>
          Plug the screen in. With no Wi-Fi saved (or after 6 failed tries on the saved one) it opens its own Wi-Fi called{' '}
          <strong>ESPER-XXXXXX</strong>, with no password.
        </li>
        <li>
          Join that network in {ON_IOS ? 'Settings → Wi-Fi' : ON_ANDROID ? 'your phone’s Wi-Fi settings' : 'your Wi-Fi settings'}.{' '}
          <button type="button" className="link-button" onClick={() => void openWifiSettings()}>
            {ON_IOS ? 'Open Settings' : 'Open Wi-Fi settings'}
          </button>
          . It has no internet; that’s expected.
          {ON_ANDROID ? ' If Android asks whether to stay connected, choose to stay.' : ''}
          {ON_IOS ? ' iOS opens this app’s own page in Settings; tap back to Settings, then Wi-Fi.' : ''}
        </li>
        <li>Come back here and press Find networks.</li>
      </ol>

      <label htmlFor={addressId}>Screen’s set-up address</label>
      <div className="flash__connect-row app-actions">
        <input
          id={addressId}
          value={setup.address}
          onChange={(event) => setup.setAddress(event.target.value)}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
        <button type="button" className="button button-file button-small" onClick={() => setup.setAddress(SETUP_ADDRESS)}>
          Reset
        </button>
      </div>
      <p className="helper">
        A real screen is always {SETUP_ADDRESS} on its hotspot. To try this with the mock screen, use its address instead: your
        computer’s address and the port (10.0.2.2:PORT in the Android emulator, 127.0.0.1:PORT in the iPhone Simulator).
      </p>
      {!setup.base ? <p className="board-error">That isn’t an address.</p> : null}

      <div className="app-actions">
        <button type="button" className="button button-file button-small" onClick={() => void setup.check()} disabled={!setup.base || setup.checking}>
          Check set-up mode
        </button>
        <button
          type="button"
          className="button button-primary button-small"
          onClick={() => void setup.findNetworks()}
          disabled={!setup.base || scan.phase === 'scanning' || working}
        >
          {scan.phase === 'scanning' ? 'Looking for networks…' : 'Find networks'}
        </button>
      </div>

      {setup.checking ? <p aria-live="polite">Asking the screen (GET /status)…</p> : null}
      {setup.statusError ? (
        <p className="board-error" role="alert">
          No screen at {setup.base}: {setup.statusError}. Is this device on the screen’s ESPER Wi-Fi?
        </p>
      ) : null}
      {status ? (
        <p className="helper" aria-live="polite">
          {status.setup
            ? `${status.hotspot} is in set-up mode.`
            : `${status.hotspot} isn’t in set-up mode${status.url ? `: it is on Wi-Fi at ${status.url}` : ''}.`}{' '}
          Last join: {status.state}
          {status.ssid ? ` (${status.ssid})` : ''}.
        </p>
      ) : null}
      {scan.phase === 'error' ? (
        <p className="board-error" role="alert">
          Couldn’t get the list of networks: {scan.message}
        </p>
      ) : null}

      {scan.phase === 'done' ? (
        <form className="setup__form" onSubmit={submit}>
          {networks.length ? (
            <fieldset className="setup__networks">
              <legend>Wi-Fi the screen can see</legend>
              {networks.map((net) => (
                <label key={net.ssid} className="setup__network">
                  <input type="radio" name="setup-network" value={net.ssid} checked={network === net.ssid} onChange={() => setNetwork(net.ssid)} />
                  <span>
                    {net.ssid} {net.locked ? '🔒' : '(open)'} <span className="helper">{net.rssi} dBm</span>
                  </span>
                </label>
              ))}
              <label className="setup__network">
                <input type="radio" name="setup-network" value={OTHER} checked={network === OTHER} onChange={() => setNetwork(OTHER)} />
                <span>Other network…</span>
              </label>
            </fieldset>
          ) : (
            <p className="helper">The screen didn’t find any networks. Type the name instead.</p>
          )}
          {network === OTHER || !networks.length ? (
            <label>
              Network name
              <input value={other} onChange={(event) => setOther(event.target.value)} maxLength={32} autoCapitalize="none" autoCorrect="off" />
            </label>
          ) : null}
          <label>
            Password
            <input
              type={reveal ? 'text' : 'password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              maxLength={64}
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
            />
          </label>
          <label className="setup__reveal">
            <input type="checkbox" checked={reveal} onChange={(event) => setReveal(event.target.checked)} /> Show password
          </label>
          <button type="submit" className="button button-primary" disabled={!ssid || working}>
            Join {ssid || 'the network'}
          </button>
        </form>
      ) : null}

      <JoinStatus join={join} onCheckScreen={onCheckScreen} onReset={setup.reset} />

      {ON_ANDROID ? (
        <p className="helper">
          <button
            type="button"
            className="link-button"
            onClick={() => {
              const asked = callAndroid((bridge) => bridge.requestNearbyWifi())
              addAppLog('wifi', `Nearby Wi-Fi devices permission: ${asked?.detail ?? 'no answer'}`, asked?.ok ? 'info' : 'warn')
            }}
          >
            Allow “Nearby Wi-Fi devices”
          </button>{' '}
          (Android 13 and newer). Not needed yet: it is for joining the screen’s hotspot from inside the app later.
        </p>
      ) : null}
    </section>
  )
}

function JoinStatus({ join, onCheckScreen, onReset }: { join: Setup['join']; onCheckScreen: () => void; onReset: () => void }) {
  switch (join.phase) {
    case 'idle':
      return null
    case 'sending':
      return <p aria-live="polite">Sending the details to the screen (POST /wifi)…</p>
    case 'joining':
      return (
        <p aria-live="polite">
          Joining {join.ssid}…{' '}
          {join.waiting ? 'Waiting for the screen; if this doesn’t change, rejoin the ESPER Wi-Fi.' : '(asking GET /status every second)'}
        </p>
      )
    case 'joined':
      return (
        <div className="flash__status flash__status--done" aria-live="polite">
          <p>
            Your screen is on {join.ssid} at <code>{join.url}</code>
            {join.localUrl ? (
              <>
                {' '}
                (also <code>{join.localUrl}</code>)
              </>
            ) : null}
            . Wi-Fi sends go there now.
          </p>
          <p>Switch this device back to {join.ssid}, then check the screen. Its hotspot turns off by itself 90 seconds after joining.</p>
          <div className="app-actions">
            <button type="button" className="button button-primary button-small" onClick={onCheckScreen}>
              Check the screen
            </button>
            <button type="button" className="button button-file button-small" onClick={onReset}>
              Done
            </button>
          </div>
        </div>
      )
    case 'failed':
      return (
        <div className="flash__status" aria-live="assertive">
          <p className="board-error" role="alert">
            {problemWords(join.problem, join.ssid)}
          </p>
          <p className="helper">The screen said: {join.problem || 'no reason'}.</p>
        </div>
      )
    case 'error':
      return (
        <p className="board-error" role="alert">
          {join.message}
        </p>
      )
  }
}
