import { useState } from 'react'
import { copyText, exportText, revealFile, shareText } from '../native/files.ts'
import { IN_APP } from '../native/tauri.ts'
import { addAppLog } from '../native/appLog.ts'
import { ON_ANDROID, ON_IOS } from '../native/platform.ts'

/** Copy and Export buttons for a log, with what happened. */
export default function LogTools({ what, text, onClear }: { what: 'screen-log' | 'app-log'; text: () => string; onClear?: () => void }) {
  const [message, setMessage] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const name = what === 'screen-log' ? 'screen log' : 'app log'

  async function copy() {
    try {
      setMessage(await copyText(text(), name))
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
    }
    setSaved(null)
  }

  async function save() {
    try {
      const result = await exportText(what, text())
      setMessage(result.message)
      setSaved(result.path)
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error))
      setSaved(null)
    }
  }

  return (
    <div className="log-tools">
      <button type="button" className="button button-file button-small" onClick={() => void copy()}>
        Copy
      </button>
      <button type="button" className="button button-file button-small" onClick={() => void save()}>
        Export
      </button>
      {ON_ANDROID || ON_IOS ? (
        <button
          type="button"
          className="button button-file button-small"
          onClick={() => {
            shareText(`Kybernetics ${name}`, text()).then(
              () => addAppLog('app', `shared the ${name}`),
              (error) => addAppLog('app', `couldn't share the ${name}: ${String(error)}`, 'error'),
            )
          }}
        >
          Share
        </button>
      ) : null}
      {onClear ? (
        <button type="button" className="button button-file button-small" onClick={onClear}>
          Clear
        </button>
      ) : null}
      {message ? (
        <span className="helper log-tools__message" role="status">
          {message}
          {saved && IN_APP && !ON_ANDROID && !ON_IOS ? (
            <>
              {' '}
              <button type="button" className="link-button" onClick={() => void revealFile(saved)}>
                Show in Finder
              </button>
            </>
          ) : null}
        </span>
      ) : null}
    </div>
  )
}
