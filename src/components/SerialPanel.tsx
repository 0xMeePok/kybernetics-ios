import { useEffect, useId, useMemo, useRef } from 'react'
import { FLASH_COPY } from '../flash/copy.ts'
import { checkBoardLog, type Check, type Expected, type LogLine } from '../flash/serialLog.ts'
import './serial-panel.css'

type SerialPanelProps = {
  log: LogLine[]
  expected: Expected | null
  /** True while a screen is connected over Wi-Fi and its log is being read. */
  monitoring: boolean
  /** Lines a page asks the board for every few seconds, left out so they don't bury the rest. */
  hide?: RegExp
}

const MARK: Record<Check['status'], string> = { ok: '✓', bad: '✗', waiting: '…' }

/** The screen's own log, read over Wi-Fi (GET /log), and what it says about the picture. */
export default function SerialPanel(props: SerialPanelProps) {
  const { log, expected, monitoring } = props
  const headingId = useId()
  const pre = useRef<HTMLPreElement>(null)
  const checks = useMemo(() => checkBoardLog(log, expected), [log, expected])
  const { hide } = props
  const shown = useMemo(() => (hide ? log.filter((line) => !hide.test(line.text)) : log), [log, hide])
  const heardBoard = log.some((line) => line.source === 'board')

  useEffect(() => {
    const element = pre.current
    if (element) element.scrollTop = element.scrollHeight
  }, [shown])

  return (
    <section className="serial" aria-labelledby={headingId}>
      <h3 id={headingId}>{FLASH_COPY.serialHeading}</h3>
      <p className="helper">{FLASH_COPY.serialHelperWifi}</p>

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

      <pre ref={pre} className="serial__log" aria-live="off" tabIndex={0}>
        {shown.length
          ? shown.map((line, index) => (
              <span key={index} className={`serial__line serial__line--${line.source}`}>
                {line.source === 'esptool' ? '[esptool] ' : line.source === 'note' ? '[note] ' : ''}
                {line.text}
                {'\n'}
              </span>
            ))
          : monitoring
              ? FLASH_COPY.serialListening
              : FLASH_COPY.serialEmpty}
      </pre>
    </section>
  )
}
