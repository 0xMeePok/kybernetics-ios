import { useEffect, useMemo, useRef, useState } from 'react'
import { clearAppLog, formatAppLog, formatAppLogLine, useAppLog, type AppLogKind } from '../native/appLog.ts'
import LogTools from './LogTools.tsx'

type Filter = 'all' | AppLogKind

const FILTERS: Array<[Filter, string]> = [
  ['all', 'All'],
  ['http', 'Requests'],
  ['discovery', 'Discovery'],
  ['wifi', 'Wi-Fi'],
  ['app', 'App'],
]

const POLL = /^GET \S+\/log\?since=/

/** The app's own log: every request to the screen, discovery, Wi-Fi and what the app did. */
export default function AppLogPanel() {
  const entries = useAppLog()
  const [filter, setFilter] = useState<Filter>('all')
  const [hidePolls, setHidePolls] = useState(false)
  const pre = useRef<HTMLPreElement>(null)
  const stick = useRef(true)
  const shown = useMemo(
    () =>
      entries.filter(
        (entry) => (filter === 'all' || entry.kind === filter) && !(hidePolls && entry.kind === 'http' && entry.level === 'info' && POLL.test(entry.text)),
      ),
    [entries, filter, hidePolls],
  )

  useEffect(() => {
    const element = pre.current
    if (element && stick.current) element.scrollTop = element.scrollHeight
  }, [shown])

  return (
    <section className="panel app-log" aria-label="App log">
      <div className="app-log__top">
        <h2>App log</h2>
        <div className="app-log__filters" role="radiogroup" aria-label="Which lines to show">
          {FILTERS.map(([value, label]) => (
            <label key={value} className="serial__view">
              <input type="radio" name="app-log-filter" value={value} checked={filter === value} onChange={() => setFilter(value)} />
              {label}
            </label>
          ))}
          <label className="serial__view">
            <input type="checkbox" checked={hidePolls} onChange={(event) => setHidePolls(event.target.checked)} />
            Hide /log reads
          </label>
        </div>
      </div>
      <p className="helper">Every request this app makes, with its status, size and time; discovery; Wi-Fi; and what the app did.</p>
      <pre
        ref={pre}
        className="serial__log app-log__lines"
        tabIndex={0}
        onScroll={(event) => {
          const element = event.currentTarget
          stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24
        }}
      >
        {shown.length
          ? shown.map((entry) => (
              <span key={entry.id} className={`app-log__line app-log__line--${entry.level}`}>
                {formatAppLogLine(entry)}
                {'\n'}
              </span>
            ))
          : 'Nothing yet.'}
      </pre>
      <div className="serial__actions app-actions">
        <LogTools what="app-log" text={() => formatAppLog(shown)} onClear={clearAppLog} />
      </div>
    </section>
  )
}
