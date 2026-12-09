import { useId, useState } from 'react'
import { FLASH_COPY, problemMessage } from '../flash/copy.ts'
import { busy, type FlashState } from '../flash/useFlash.ts'
import { onSharedNetwork, useScreenWifi, type OwnWifi } from '../flash/screenWifi.ts'
import ScreenWifiConnect from './ScreenWifiConnect.tsx'
import { SELF, targetBoards, targetName, targetsSelf, toggleSendTarget, useLinked, useSendTarget, type Linked, type NetworkScreen, type SendTarget } from '../link/linked.ts'
import './flash-panel.css'

type FlashPanelProps = {
  state: FlashState
  /** Why nothing can be sent right now, or null when it can. */
  blocked: string | null
  onStartWifi: () => void
  onDismiss: () => void
  /** The screen's own Wi-Fi's name and password, once it told this phone: for the card in the box. */
  ownWifi?: OwnWifi | null
  /**
   * Sends straight to other screens on the shared network (the Boards page), then, with `self`, to
   * this one too. Without it, sends only go to this screen.
   */
  onStartLinked?: (to: NetworkScreen[], self: boolean) => void
}

function percent(fraction: number): number {
  return Math.round(Math.max(0, Math.min(1, fraction)) * 100)
}

export default function FlashPanel(props: FlashPanelProps) {
  const { state, blocked } = props
  // Sends go to the screen whose own Wi-Fi this phone joined (the app has no USB).
  const screenWifi = useScreenWifi().screen
  const wireless = screenWifi !== null
  const helperId = useId()
  const working = busy(state)
  const held = working || blocked !== null
  const wifiDisabled = held || !wireless
  const linked = useLinked()
  const target = useSendTarget()
  // Other screens only while this page reaches one on the shared network (Boards).
  const canLink = Boolean(props.onStartLinked) && onSharedNetwork(screenWifi) && linked.children.length > 0
  // Null: only this screen.
  const to = canLink ? targetBoards(target, linked) : null
  // This screen too, once the others have it.
  const self = to !== null && targetsSelf(target, linked)

  // Why a button that looks available can't go yet, said when it's clicked.
  const [why, setWhy] = useState<string | null>(null)
  let helper: string = wireless ? FLASH_COPY.helperWifi : FLASH_COPY.connectFirst
  if (to) helper = self ? FLASH_COPY.linkedSelfHelper : FLASH_COPY.linkedHelper
  if (blocked) helper = blocked
  else if (why) helper = why

  return (
    <section className="flash" aria-label="Put it on your screen">
      {canLink ? <SendTo linked={linked} target={target} disabled={working} /> : null}
      <ScreenWifiConnect disabled={working} />
      <div className={`flash__buttons${to ? ' flash__buttons--one' : ''}`}>
        {to ? (
          <SendButton
            label={FLASH_COPY.sendLinked(targetName(target, linked))}
            disabled={held || !screenWifi}
            describedBy={helperId}
            onClick={() => {
              setWhy(null)
              props.onStartLinked?.(to, self)
            }}
            onBlocked={() => setWhy(!screenWifi ? FLASH_COPY.connectFirst : null)}
          />
        ) : null}
        {!to ? (
          <SendButton
            label={FLASH_COPY.sendWifi}
            disabled={wifiDisabled}
            describedBy={helperId}
            onClick={() => {
              setWhy(null)
              props.onStartWifi()
            }}
            onBlocked={() => setWhy(!wireless ? FLASH_COPY.connectFirst : null)}
          />
        ) : null}
      </div>
      <p id={helperId} className="helper flash__helper">
        {helper}
      </p>
      <FlashStatus {...props} />
      {props.ownWifi ? (
        <p className="helper flash__own-wifi" role="status">
          {FLASH_COPY.ownWifi} <strong>{props.ownWifi.name}</strong> · {FLASH_COPY.ownWifiPassword}{' '}
          <strong>{props.ownWifi.password}</strong>
        </p>
      ) : null}
    </section>
  )
}

/** Where sends go: this screen, other screens on the shared network, or any mix of them. */
function SendTo({ linked, target, disabled }: { linked: Linked; target: SendTarget; disabled: boolean }) {
  const self = targetsSelf(target, linked)
  const boards = targetBoards(target, linked) ?? []
  const picked = (self ? 1 : 0) + boards.length
  const items = [
    { id: SELF, name: FLASH_COPY.sendToThis, on: true, checked: self },
    ...linked.children.map((child) => ({ id: child.mac, name: child.name, on: child.on, checked: boards.includes(child) })),
  ]
  return (
    <fieldset className="flash__send-to">
      <legend className="field__label">{FLASH_COPY.sendTo}</legend>
      {items.map((item) => (
        <label key={item.id} className="flash__send-to-item">
          <input
            type="checkbox"
            name="send-to"
            value={item.id}
            checked={item.checked}
            // One stays ticked: a send has to go somewhere.
            disabled={disabled || (item.checked && picked === 1)}
            onChange={() => toggleSendTarget(item.id)}
          />
          <span>{item.name}</span>
          {item.on ? null : <span className="helper">{FLASH_COPY.sendToOff}</span>}
        </label>
      ))}
    </fieldset>
  )
}

function SendButton({
  label,
  disabled,
  describedBy,
  onClick,
  onBlocked,
}: {
  label: string
  disabled: boolean
  describedBy: string
  onClick: () => void
  /** Clicked while it can't go. */
  onBlocked?: () => void
}) {
  return (
    <button
      type="button"
      className="button button-primary flash__button"
      aria-describedby={describedBy}
      aria-disabled={disabled || undefined}
      onClick={() => {
        if (!disabled) onClick()
        else onBlocked?.()
      }}
    >
      {label}
    </button>
  )
}

function DismissButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="flash__dismiss" aria-label={FLASH_COPY.dismiss} title={FLASH_COPY.dismiss} onClick={onClick}>
      ×
    </button>
  )
}


function FlashStatus({ state, onDismiss }: FlashPanelProps) {
  switch (state.phase) {
    case 'idle':
      return <p className="visually-hidden" aria-live="polite" />
    case 'preparing':
    case 'restarting': {
      const text = state.phase === 'preparing' ? FLASH_COPY.preparing : FLASH_COPY.restarting
      return (
        <div className="flash__status" aria-live="polite">
          <p>{text}</p>
          <div className="flash__bar flash__bar--busy" role="progressbar" aria-label={text} />
        </div>
      )
    }
    case 'sending': {
      const text =
        state.route === 'link'
          ? FLASH_COPY.sendingLinked(state.to ?? 'the other board')
          : FLASH_COPY.sendingWifi
      const value = percent(state.fraction)
      return (
        <div className="flash__status" aria-live="polite">
          <p>
            {text} {value}%
          </p>
          <div
            className="flash__bar"
            role="progressbar"
            aria-label={text}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={value}
          >
            <span style={{ width: `${value}%` }} />
          </div>
        </div>
      )
    }
    case 'done':
      return (
        <div className="flash__status flash__status--done flash__status--dismissable" aria-live="polite">
          <DismissButton onClick={onDismiss} />
          <p>{state.linked ? FLASH_COPY.doneBoth : state.route === 'link' ? FLASH_COPY.doneLinked : FLASH_COPY.done}</p>
        </div>
      )
    case 'error':
      return (
        <div className="flash__status flash__status--dismissable" aria-live="assertive">
          <DismissButton onClick={onDismiss} />
          <p className="board-error" role="alert">
            {problemMessage(state.problem, state.detail)}
          </p>
        </div>
      )
  }
}
