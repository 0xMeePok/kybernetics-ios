import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isBoardId, type BoardId } from '../boards.ts'
import type { Size } from '../crop.ts'
import { problemFor, type FlashProblem } from './copy.ts'
import { prepareDeviceAsset, type FlashSource } from './deviceAsset.ts'
import { packMediaImage, readMediaHeader } from './mediaImage.ts'
import { readOnScreen, reconcileOnScreen, saveOnScreen, type OnScreen } from './onScreen.ts'
import { MAX_LOG_LINES, reportedPicture, type Expected, type LogLine } from './serialLog.ts'
import { currentScreenWifi, onSharedNetwork, useScreenWifi, type OwnWifi, type ScreenWifi } from './screenWifi.ts'
import type { HubPort } from '../link/hub.ts'
import { networkScreensNow, updateLinkedBoard, type NetworkScreen } from '../link/linked.ts'
import { rememberOwnWifi } from '../link/ownWifi.ts'

/**
 * Sending to a screen, in the app: everything goes over Wi-Fi, to the screen whose own Wi-Fi this
 * phone joined (screenWifi.ts), or to screens on a shared network (Boards). The website's version
 * also sends and updates over USB; the app has no USB at all.
 */

/** Commands to the other screens on the shared network (Boards). */
export type ScreenNetwork = { command: (mac: string, line: string) => Promise<void> }

/** Wi-Fi to this screen, or to other screens on the shared network. */
export type FlashRoute = 'wifi' | 'link'

export type FlashState =
  | { phase: 'idle' }
  | { phase: 'preparing'; route: FlashRoute }
  /** Over the shared network, `to` names the screen it's going to now. */
  | { phase: 'sending'; route: FlashRoute; fraction: number; to?: string }
  | { phase: 'restarting' }
  /** `linked`: this screen after that many others (over the shared network). */
  | { phase: 'done'; route: FlashRoute; linked?: number }
  | { phase: 'error'; route: FlashRoute; problem: FlashProblem; detail?: string }

/** The pieces that talk to the outside world, swappable in tests. */
export type FlashDriver = {
  prepareDeviceAsset: typeof prepareDeviceAsset
}

export const browserDriver: FlashDriver = { prepareDeviceAsset }

let activeDriver = browserDriver

/** Tests swap in a fake; pass nothing to restore the real one. */
export function setFlashDriver(next?: Partial<FlashDriver>) {
  activeDriver = next ? { ...browserDriver, ...next } : browserDriver
}

export function busy(state: FlashState): boolean {
  return state.phase === 'preparing' || state.phase === 'sending' || state.phase === 'restarting'
}

type Options = {
  screen: Size
  budget: number
  /** What to send, worked out when the button is clicked. */
  source: () => Promise<FlashSource>
  /** Which item that is, to mark it "On the screen" once it gets there. */
  identity: () => { item: string; version: string } | null
  /** The backlight while it shows, in percent; left out, it's up to what is sent. */
  brightness?: number
}

export function useFlash({ screen, budget, source, identity, brightness }: Options) {
  const [state, setState] = useState<FlashState>({ phase: 'idle' })
  const [log, setLog] = useState<LogLine[]>([])
  const [expected, setExpected] = useState<Expected | null>(null)
  const [onScreen, setOnScreenState] = useState<OnScreen | null>(() => readOnScreen())
  /** The picture being sent, until it is on the screen. */
  const pending = useRef<OnScreen | null>(null)
  const running = useRef(false)
  /** The screen this app reaches over Wi-Fi, if any (screenWifi.ts). */
  const wifiScreen = useScreenWifi().screen
  const board: BoardId | null = wifiScreen && isBoardId(wifiScreen.info.board) ? wifiScreen.info.board : null

  /** Hears every line the connected screen logs. */
  const onLine = useCallback(
    (listener: (line: string) => void) => {
      if (!wifiScreen) return () => {}
      return wifiScreen.onLine(listener)
    },
    [wifiScreen],
  )

  const addLog = useCallback((source: LogLine['source'], lines: string[]) => {
    if (lines.length) setLog((all) => [...all, ...lines.map((text) => ({ source, text }))].slice(-MAX_LOG_LINES))
  }, [])

  // What the screen says over Wi-Fi goes in the log.
  useEffect(() => {
    if (!wifiScreen) return
    return wifiScreen.onLine((line) => addLog('board', [line]))
  }, [wifiScreen, addLog])

  const setOnScreen = useCallback((value: OnScreen | null) => {
    saveOnScreen(value)
    setOnScreenState(value)
  }, [])

  // The digital clock asks for the time when it doesn't know it (after a send or a power cut):
  // answer over Wi-Fi, from whichever page is open.
  const answeredClock = useRef<LogLine | null>(null)
  useEffect(() => {
    let asked: LogLine | null = null
    for (let i = log.length - 1; i >= 0 && !asked; i--) {
      if (log[i]!.source === 'board' && /clock: needs the time/.test(log[i]!.text)) asked = log[i]!
    }
    const open = currentScreenWifi()
    if (!asked || asked === answeredClock.current || !open) return
    answeredClock.current = asked
    const now = new Date()
    void open.sendLine(`time ${now.getTime()} ${-now.getTimezoneOffset()}`).catch(() => {})
  }, [log])

  // Its own Wi-Fi's name and password, which the screen tells a phone on that Wi-Fi (GET /info).
  const ownWifi = useMemo<OwnWifi | null>(() => {
    const info = wifiScreen?.info
    return info?.own && info.password ? { name: info.own, password: info.password } : null
  }, [wifiScreen])

  // Kept for the Boards page, to join this screen again.
  useEffect(() => {
    if (ownWifi) rememberOwnWifi(ownWifi)
  }, [ownWifi])

  // The screen's own log has the final say: it reports the CRC of the picture it stored.
  useEffect(() => {
    const reported = reportedPicture(log)
    if (!reported) return
    setOnScreenState((current) => {
      const next = reconcileOnScreen(current, pending.current, reported)
      if (next !== current) saveOnScreen(next)
      return next
    })
  }, [log])

  /** The screen accepted the picture: it checked its CRC. */
  function markSent() {
    if (pending.current) setOnScreen(pending.current)
  }

  const fail = useCallback((route: FlashRoute, error: unknown) => {
    setState({ phase: 'error', route, ...problemFor(error) })
  }, [])

  /** The picture as the screen stores it. `forThisBoard` is false when it goes to other screens. */
  async function prepareImage(driver: FlashDriver, forThisBoard = true): Promise<Uint8Array> {
    const asset = await driver.prepareDeviceAsset(await source(), screen, budget)
    const image = packMediaImage(asset.kind, asset.bytes, screen, brightness)
    const header = readMediaHeader(image)
    if (header && forThisBoard) {
      setExpected({ board, crc32: header.crc32, length: header.length })
      const which = identity()
      pending.current = { item: which?.item ?? null, version: which?.version ?? '', crc32: header.crc32, length: header.length }
    }
    return image
  }

  /** The screen connected over Wi-Fi, as lines and commands (Proximity); null without one. */
  function wifiPort(): HubPort | null {
    return currentScreenWifi()?.port() ?? null
  }

  /** The other screens on the shared network, through the screen this app reaches there; null when it reaches none. */
  function network(): ScreenNetwork | null {
    const bridge = currentScreenWifi()
    if (!onSharedNetwork(bridge)) return null
    return {
      command: async (mac, line) => {
        const screen = networkScreensNow().find((item) => item.mac === mac)
        if (screen) await bridge.peer(screen.address).sendLine(line)
      },
    }
  }

  /**
   * Straight to each of `to` on the shared network, all at once: each screen saves at its own
   * pace, so the wait is the slowest one's rather than all of theirs. With `last` false, more
   * follows (this screen), so it doesn't say it's done. True if it all went.
   */
  async function sendOverNetwork(to: NetworkScreen[], last = true): Promise<boolean> {
    const bridge = currentScreenWifi()
    if (!onSharedNetwork(bridge)) {
      setState({ phase: 'error', route: 'link', problem: 'no-network' })
      return false
    }
    try {
      setState({ phase: 'preparing', route: 'link' })
      const image = await prepareImage(activeDriver, false)
      const header = readMediaHeader(image)
      const label = to.length === 1 ? to[0]!.name : `${to.length} screens`
      const fractions = to.map(() => 0)
      const show = () => setState({ phase: 'sending', route: 'link', fraction: fractions.reduce((all, part) => all + part, 0) / to.length, to: label })
      show()
      const results = await Promise.allSettled(
        to.map(async (board, index) => {
          await bridge.peer(board.address).sendMedia(image, (fraction) => {
            fractions[index] = fraction
            show()
          })
          updateLinkedBoard(board.mac, { on: true, ...(header ? { kind: null, crc32: header.crc32, length: header.length } : {}) })
        }),
      )
      const failed = results.flatMap((result, index) => (result.status === 'rejected' ? [{ board: to[index]!, reason: result.reason as unknown }] : []))
      if (failed.length) {
        for (const { board } of failed) updateLinkedBoard(board.mac, { on: false })
        fail('link', failed[0]!.reason)
        return false
      }
      if (last) setState({ phase: 'done', route: 'link' })
      return true
    } catch (error) {
      fail('link', error)
      return false
    }
  }

  /** Sends one of the player's commands over Wi-Fi. False when no screen is connected. */
  async function sendLine(text: string): Promise<boolean> {
    const open = currentScreenWifi()
    if (!open) return false
    try {
      await open.sendLine(text)
      return true
    } catch {
      return false
    }
  }

  /** To the screen connected over its own Wi-Fi. `linked`: how many other screens got it first. */
  async function sendOverScreenWifi(to: ScreenWifi, linked = 0) {
    const driver = activeDriver
    setState({ phase: 'preparing', route: 'wifi' })
    try {
      const image = await prepareImage(driver)
      setState({ phase: 'sending', route: 'wifi', fraction: 0 })
      await to.sendMedia(image, (fraction) => setState({ phase: 'sending', route: 'wifi', fraction }))
      markSent()
      setState({ phase: 'done', route: 'wifi', ...(linked ? { linked } : {}) })
    } catch (error) {
      fail('wifi', error)
    }
  }

  function run(task: () => Promise<void>) {
    if (running.current) return
    running.current = true
    void task().finally(() => {
      running.current = false
    })
  }

  function startWifi() {
    const over = currentScreenWifi()
    if (over) run(() => sendOverScreenWifi(over))
  }

  /** To each of `to` on the shared network, then, with `self`, to the screen this app is connected to. */
  function startLinked(to: NetworkScreen[], self = false) {
    if (!to.length) return
    run(async () => {
      const over = currentScreenWifi()
      if (!(await sendOverNetwork(to, !self)) || !self || !over) return
      await sendOverScreenWifi(over, to.length)
    })
  }

  /** Clears a finished or failed send's message. */
  const dismiss = useCallback(() => {
    setState((current) => (current.phase === 'done' || current.phase === 'error' ? { phase: 'idle' } : current))
  }, [])

  return {
    state,
    /** The screen's own Wi-Fi's name and password, once it told this phone (on its Wi-Fi). */
    ownWifi,
    /** The connected screen's board, as it says. */
    board,
    log,
    expected,
    /** True while a screen is connected and its log is being read. */
    monitoring: Boolean(wifiScreen),
    /** Lines reach a screen: over Wi-Fi to the one this app is connected to. */
    connected: Boolean(wifiScreen),
    onScreen,
    startWifi,
    startLinked,
    /** The other screens on the shared network, when this app reaches one there. */
    network,
    /** The connected screen's lines and commands; null without one. */
    port: wifiPort,
    /** The same (the website opens USB here first; the app only has Wi-Fi). */
    connectPort: async () => wifiPort(),
    onLine,
    dismiss,
    sendLine,
  }
}
