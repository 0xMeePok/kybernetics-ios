import { useId, useState, type FormEvent } from 'react'
import { FLASH_COPY, problemMessage } from '../flash/copy.ts'
import type { KnownDevice } from '../flash/deviceStore.ts'
import { toggleSendTo, useScreens } from '../flash/screens.ts'
import { busy, type ConnectState, type FlashState } from '../flash/useFlash.ts'
import type { ScreenInfo } from '../flash/wifi.ts'
import { navigate } from '../route.ts'
import './flash-panel.css'

function percent(fraction: number): number {
  return Math.round(Math.max(0, Math.min(1, fraction)) * 100)
}

type SendProps = {
  state: FlashState
  /** Why nothing can be sent right now, or null when it can. */
  blocked: string | null
  /** The screen's Wi-Fi address, once this app knows it. */
  screenUrl: string | null
  onStartWifi: () => void
  onDismiss: () => void
}

/**
 * "Send over Wi-Fi" and how it is going, with a "Send to" list once the app knows more than one
 * screen. The website's USB buttons, board picker and Link targets aren't here: the app is Wi-Fi only.
 */
export default function FlashPanel({ state, blocked, screenUrl, onStartWifi, onDismiss }: SendProps) {
  const helperId = useId()
  const { screens, sendTo } = useScreens()
  const working = busy(state)
  const ticked = screens.filter((screen) => sendTo.includes(screen.url))
  const many = screenUrl !== null && screens.length > 1 && ticked.length > 1
  const disabled = working || blocked !== null || screenUrl === null
  const helper = blocked ?? (screenUrl ? (many ? FLASH_COPY.helperMany : FLASH_COPY.helperWifi) : FLASH_COPY.connectFirst)
  return (
    <section className="flash" aria-label="Put it on your screen">
      {screenUrl && screens.length > 1 ? <SendTo current={screenUrl} disabled={working} /> : null}
      <div className="flash__buttons flash__buttons--one">
        <button
          type="button"
          className="button button-primary flash__button"
          aria-describedby={helperId}
          aria-disabled={disabled || undefined}
          onClick={() => {
            if (!disabled) onStartWifi()
          }}
        >
          {many ? FLASH_COPY.sendToMany(ticked.length) : FLASH_COPY.sendWifi}
        </button>
      </div>
      <p id={helperId} className="helper flash__helper">
        {screenUrl && !many ? (
          <>
            {FLASH_COPY.sendingTo} <code>{screenUrl}</code>.{' '}
          </>
        ) : null}
        {helper}
      </p>
      {screenUrl ? null : (
        <button type="button" className="button button-file" onClick={() => navigate('screen')}>
          {FLASH_COPY.findScreen}
        </button>
      )}
      <FlashStatus state={state} onDismiss={onDismiss} />
    </section>
  )
}

/** Which of the screens this app knows a send goes to. One stays ticked: a send has to go somewhere. */
function SendTo({ current, disabled }: { current: string; disabled: boolean }) {
  const { screens, sendTo } = useScreens()
  const picked = screens.filter((screen) => sendTo.includes(screen.url)).length
  return (
    <fieldset className="flash__send-to">
      <legend className="field__label">{FLASH_COPY.sendTo}</legend>
      {screens.map((screen) => {
        const checked = sendTo.includes(screen.url) || (picked === 0 && screen.url === current)
        return (
          <label key={screen.url} className="flash__send-to-item">
            <input
              type="checkbox"
              name="send-to"
              value={screen.url}
              checked={checked}
              disabled={disabled || (checked && picked <= 1)}
              onChange={() => toggleSendTo(screen.url)}
            />
            <span>{screen.name}</span>
            <span className="helper">{screen.url === current ? 'this screen' : new URL(screen.url).host}</span>
          </label>
        )
      })}
    </fieldset>
  )
}

function DismissButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="flash__dismiss" aria-label={FLASH_COPY.dismiss} title={FLASH_COPY.dismiss} onClick={onClick}>
      ×
    </button>
  )
}

function FlashStatus({ state, onDismiss }: { state: FlashState; onDismiss: () => void }) {
  switch (state.phase) {
    case 'idle':
      return <p className="visually-hidden" aria-live="polite" />
    case 'preparing':
      return (
        <div className="flash__status" aria-live="polite">
          <p>{FLASH_COPY.preparing}</p>
          <div className="flash__bar flash__bar--busy" role="progressbar" aria-label={FLASH_COPY.preparing} />
        </div>
      )
    case 'sending': {
      const value = percent(state.fraction)
      const text = state.count > 1 ? `Sending to ${state.to} (${state.index + 1} of ${state.count})…` : FLASH_COPY.sendingWifi
      return (
        <div className="flash__status" aria-live="polite">
          <p>
            {text} {value}%
          </p>
          <div className="flash__bar" role="progressbar" aria-label={text} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
            <span style={{ width: `${value}%` }} />
          </div>
        </div>
      )
    }
    case 'done':
      return (
        <div className="flash__status flash__status--done flash__status--dismissable" aria-live="polite">
          <DismissButton onClick={onDismiss} />
          <p>{state.to.length > 1 ? `Done. ${state.to.join(', ')} are showing it now.` : FLASH_COPY.done}</p>
          <p className="helper">{FLASH_COPY.doneSentWifi}</p>
          {state.failed.map((failure) => (
            <p key={failure.name} className="board-error">
              {failure.name}: {failure.why}
            </p>
          ))}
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

type ConnectProps = {
  device: KnownDevice | null
  info: ScreenInfo | null
  connect: ConnectState
  disabled: boolean
  onConnect: (input: string) => void
  onCheck: () => void
  onForget: () => void
}

/** Which screen sends go to, or a box to find it by name or address. */
export function ScreenConnect({ device, info, connect, disabled, onConnect, onCheck, onForget }: ConnectProps) {
  const [input, setInput] = useState('')
  const inputId = useId()
  const helperId = useId()
  const checking = connect.status === 'checking'

  const failure =
    connect.status === 'failed' ? (
      <div aria-live="assertive">
        <p className="board-error" role="alert">
          {connect.problem === 'bad-address'
            ? FLASH_COPY.connectBad
            : connect.problem === 'other-screen'
              ? FLASH_COPY.connectOther
              : FLASH_COPY.connectUnreachable}
        </p>
        {connect.detail && connect.problem === 'unreachable' ? <p className="helper">{connect.detail}</p> : null}
      </div>
    ) : null

  if (device) {
    return (
      <section className="panel flash__known" aria-label={FLASH_COPY.connectHeading}>
        <h2>{FLASH_COPY.connectHeading}</h2>
        <p className="flash__screen">
          {FLASH_COPY.sendingTo} <code>{device.url}</code>
          {device.localUrl && device.localUrl !== device.url ? (
            <>
              {' '}
              (also <code>{device.localUrl}</code>)
            </>
          ) : null}
        </p>
        {info ? <InfoTable info={info} /> : null}
        <div className="flash__actions">
          <button type="button" className="button button-file" onClick={onCheck} disabled={disabled || checking}>
            {FLASH_COPY.checkAgain}
          </button>
          <button type="button" className="button button-file" onClick={onForget} disabled={disabled}>
            {FLASH_COPY.change}
          </button>
        </div>
        {checking ? <p aria-live="polite">{FLASH_COPY.connecting}</p> : null}
        {failure}
      </section>
    )
  }

  return (
    <form
      className="panel flash__connect"
      onSubmit={(event: FormEvent) => {
        event.preventDefault()
        if (input.trim() && !checking) onConnect(input)
      }}
    >
      <label htmlFor={inputId}>{FLASH_COPY.connectHeading}</label>
      <p id={helperId} className="helper">
        {FLASH_COPY.connectHelper}
      </p>
      <div className="flash__connect-row">
        <input
          id={inputId}
          aria-describedby={helperId}
          aria-label={FLASH_COPY.connectLabel}
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder={FLASH_COPY.connectPlaceholder}
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          disabled={disabled}
        />
        <button type="submit" className="button button-file" disabled={disabled || checking || !input.trim()}>
          {FLASH_COPY.connect}
        </button>
      </div>
      {checking ? <p aria-live="polite">{FLASH_COPY.connecting}</p> : null}
      {failure}
    </form>
  )
}

/** What the screen said about itself in GET /info. */
export function InfoTable({ info }: { info: ScreenInfo }) {
  return (
    <dl className="info-table">
      <dt>Player</dt>
      <dd>
        {info.firmware ?? '?'} {info.version ?? ''}
      </dd>
      <dt>Name</dt>
      <dd>{info.hostname ? `${info.hostname}.local · set-up Wi-Fi ${info.hostname.toUpperCase()}` : '?'}</dd>
      <dt>Screen</dt>
      <dd>{info.screen ? `${info.screen.width} × ${info.screen.height}` : '?'}</dd>
      <dt>Picture space</dt>
      <dd>{info.capacity ? `${info.capacity.toLocaleString()} bytes` : '?'}</dd>
    </dl>
  )
}
