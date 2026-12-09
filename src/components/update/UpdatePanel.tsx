import { useId, useState, type ReactNode } from 'react'
import { isBoardId, type BoardId } from '../../boards.ts'
import type { useFlash } from '../../flash/useFlash.ts'
import WifiUpdateDialog from './WifiUpdateDialog.tsx'
import '../flash-panel.css'
import '../board-screen.css'
import './update.css'

type Flash = ReturnType<typeof useFlash>

export type UpdatePanelProps = {
  flash: Pick<Flash, 'board'>
  title?: string
  /** What it's about, under the title. */
  intro?: ReactNode
  /** The board, when the screen said which it is; otherwise the person picks it. */
  board?: string | null
  /** Its firmware now, when known. */
  version?: string | null
  /** A name for it in the guide; left out: "your screen". */
  name?: string
  /** Its own Wi-Fi's name (ESPER-A1B2C3), when known. */
  wifiName?: string | null
  onDone?: () => void
}

/**
 * Updating a screen over its own Wi-Fi, with a short guide. The website also updates over USB;
 * the app has no USB, and carries the signed players itself, so it needs no internet for this.
 */
export default function UpdatePanel({ flash, title = 'Update your screen', intro, board, version, name, wifiName, onDone }: UpdatePanelProps) {
  const [open, setOpen] = useState(false)
  const headingId = useId()
  const known: BoardId | null = board && isBoardId(board) ? board : flash.board

  return (
    <section className="panel update-panel" aria-labelledby={headingId}>
      <h2 id={headingId}>{title}</h2>
      {intro ?? <p className="helper">New versions add features and fix problems. What your screen shows stays on it.</p>}
      <div className="update-panel__ways">
        <div className="update-panel__way">
          <h3>Over Wi-Fi</h3>
          <p className="helper">No cable, no buttons. Your phone joins your screen’s own Wi-Fi, and a short guide shows you each step.</p>
          <button type="button" className="button button-primary" onClick={() => setOpen(true)}>
            Update over Wi-Fi
          </button>
        </div>
      </div>
      {open ? (
        <WifiUpdateDialog
          onClose={() => setOpen(false)}
          name={name}
          board={known}
          boardKnown={known !== null}
          version={version}
          wifiName={wifiName}
          onDone={onDone ? () => onDone() : undefined}
        />
      ) : null}
    </section>
  )
}
