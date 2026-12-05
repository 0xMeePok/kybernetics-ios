import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { FLASH_COPY } from '../flash/copy.ts'
import type { WifiLogState } from '../flash/useFlash.ts'
import {
  checkBoardLog,
  isWifiLine,
  screenWifi,
  signalWords,
  type Check,
  type Expected,
  type LogLine,
  type ScreenWifi,
} from '../flash/serialLog.ts'
import LogTools from './LogTools.tsx'
import './serial-panel.css'

type SerialPanelProps = {
  log: LogLine[]
  expected: Expected | null
  /** The address the log is read from, if this app knows one. */
  knownUrl: string | null
  wifiLog: WifiLogState
  lastHeard: number | null
  onStart: () => void
  onStop: () => void
  onClear: () => void
  /** Makes Wi-Fi sends go to the screen at these addresses. */
  onUseScreen: (url: string, localUrl: string | null) => void
  /** Lines to leave out of the view (a page's own chatter), as on the website. */
  hide?: RegExp
}

const VIEW_STORAGE_KEY = 'kybernetics:serial-view'
type View = 'wifi' | 'all'

function readView(): View {
  try {
    return localStorage.getItem(VIEW_STORAGE_KEY) === 'wifi' ? 'wifi' : 'all'
  } catch {
    return 'all'
  }
}

const MARK: Record<Check['status'], string> = { ok: '✓', bad: '✗', waiting: '…' }

function lineText(line: LogLine) {
  return `${line.source === 'note' ? '[note] ' : ''}${line.text}`
}

/** The screen's own log, read over Wi-Fi (GET /log), and what it says about what it shows. */
export default function SerialPanel(props: SerialPanelProps) {
  const { log, expected, knownUrl, wifiLog, lastHeard, hide } = props
  const headingId = useId()
  const pre = useRef<HTMLPreElement>(null)
  const [view, setView] = useState<View>(readView)
  const checks = useMemo(() => checkBoardLog(log, expected), [log, expected])
  const wifi = useMemo(() => screenWifi(log), [log])
  const shown = useMemo(() => {
    const lines = view === 'wifi' ? log.filter(isWifiLine) : log
    return hide ? lines.filter((line) => !hide.test(line.text)) : lines
  }, [log, view, hide])
  const heardBoard = log.some((line) => line.source === 'board')
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const element = pre.current
    if (element) element.scrollTop = element.scrollHeight
  }, [shown])

  function chooseView(next: View) {
    setView(next)
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next)
    } catch {
      // Storage off: the choice lasts until the app restarts.
    }
  }

  return (
    <section className="serial" aria-labelledby={headingId}>
      <h3 id={headingId}>{FLASH_COPY.serialHeading}</h3>
      <p className="helper serial__status">
        {!knownUrl ? (
          FLASH_COPY.serialNoScreen
        ) : wifiLog === 'off' ? (
          `Not reading. ${FLASH_COPY.serialHelper}`
        ) : (
          <>
            {FLASH_COPY.serialReadingWifi} <code>{knownUrl}</code>
            {lastHeard ? ` · last answer ${Math.max(0, Math.round((now - lastHeard) / 1000))} s ago` : ''}
          </>
        )}
      </p>
      {wifiLog === 'failed' ? (
        <p className="board-error" role="alert">
          {FLASH_COPY.serialWifiFailed}
        </p>
      ) : null}

      {heardBoard ? <WifiCard wifi={wifi} knownUrl={knownUrl} onUseScreen={props.onUseScreen} /> : null}

      {heardBoard ? (
        <div className="serial__checks">
          <h4>{FLASH_COPY.serialChecksHeading}</h4>
          <ul>
            {checks.map((check) => (
              <li key={check.id} className={`serial__check serial__check--${check.status}`}>
                <span aria-hidden="true">{MARK[check.status]}</span>
                <span>
                  {check.label}
                  {check.detail ? <span className="helper"> {check.detail}</span> : null}
                </span>
              </li>
            ))}
          </ul>
          <p className="helper">{FLASH_COPY.serialChecksNote}</p>
        </div>
      ) : null}

      <div className="serial__views" role="radiogroup" aria-label={FLASH_COPY.serialViewLabel}>
        {(['all', 'wifi'] as const).map((option) => (
          <label key={option} className="serial__view">
            <input type="radio" name="serial-view" value={option} checked={view === option} onChange={() => chooseView(option)} />
            {option === 'wifi' ? FLASH_COPY.serialViewWifi : FLASH_COPY.serialViewAll}
          </label>
        ))}
      </div>

      <pre ref={pre} className="serial__log" aria-live="off" tabIndex={0}>
        {shown.length
          ? shown.map((line, index) => (
              <span key={index} className={`serial__line serial__line--${line.source}`}>
                {lineText(line)}
                {'\n'}
              </span>
            ))
          : log.length
            ? FLASH_COPY.serialNoWifiLines
            : wifiLog === 'on'
              ? FLASH_COPY.serialListening
              : FLASH_COPY.serialEmpty}
      </pre>

      <div className="serial__actions">
        {wifiLog === 'off' ? (
          <button type="button" className="button button-file" onClick={props.onStart} disabled={!knownUrl}>
            {FLASH_COPY.serialWatchWifi}
          </button>
        ) : (
          <button type="button" className="button button-file" onClick={props.onStop}>
            {FLASH_COPY.serialStop}
          </button>
        )}
        <LogTools what="screen-log" text={() => shown.map(lineText).join('\n') + '\n'} onClear={props.onClear} />
      </div>
    </section>
  )
}

/** What the screen would show about its Wi-Fi, for when the screen itself is dark. */
function WifiCard({
  wifi,
  knownUrl,
  onUseScreen,
}: {
  wifi: ScreenWifi | null
  knownUrl: string | null
  onUseScreen: (url: string, localUrl: string | null) => void
}) {
  return (
    <div className="serial__screen" aria-live="polite">
      <h4>{FLASH_COPY.screenWouldShow}</h4>
      {!wifi ? <p className="helper">{FLASH_COPY.wifiWaiting}</p> : null}
      {wifi?.hotspot ? (
        <div className="serial__hotspot">
          <p>
            <strong>{FLASH_COPY.setupMode}</strong>
          </p>
          <p>
            Join the Wi-Fi network <strong className="serial__ssid">{wifi.hotspot.name}</strong> (no password), then use link →
            setup (address {wifi.hotspot.url}).
          </p>
          <p className="helper">{FLASH_COPY.setupNoInternet}</p>
        </div>
      ) : null}
      {wifi?.network ? (
        <p>
          {wifi.connected ? 'On Wi-Fi ' : 'Joining '}
          <strong className="serial__ssid">{wifi.network}</strong>
          {wifi.rssi !== null && wifi.connected ? ` · signal ${signalWords(wifi.rssi)} (${wifi.rssi} dBm)` : ''}
          {wifi.connected ? '' : '…'}
        </p>
      ) : null}
      {wifi?.problem && !wifi.connected ? <p className="board-error">{wifi.problem}</p> : null}
      {wifi?.connected && wifi.url ? (
        <>
          <p>
            Address <code>{wifi.url}</code>
            {wifi.localUrl ? (
              <>
                {' '}
                (also <code>{wifi.localUrl}</code>)
              </>
            ) : null}
          </p>
          {knownUrl === wifi.url ? (
            <p className="helper">{FLASH_COPY.screenInUse}</p>
          ) : (
            <button type="button" className="button button-file" onClick={() => onUseScreen(wifi.url!, wifi.localUrl)}>
              {FLASH_COPY.useThisScreen}
            </button>
          )}
        </>
      ) : null}
    </div>
  )
}
