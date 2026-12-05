import { useCallback, useEffect, useRef, useState } from 'react'
import type { Size } from '../crop.ts'
import { addAppLog } from '../native/appLog.ts'
import { problemFor, type FlashProblem } from './copy.ts'
import { prepareDeviceAsset, type FlashSource } from './deviceAsset.ts'
import { deviceFromUrls, readKnownDevice, saveKnownDevice, type KnownDevice } from './deviceStore.ts'
import { packMediaImage, readMediaHeader } from './mediaImage.ts'
import { readOnScreen, reconcileOnScreen, saveOnScreen, type OnScreen } from './onScreen.ts'
import { forgetSavedScreen, nameFor, rememberScreen, sendTargets } from './screens.ts'
import { LineBuffer, MAX_LOG_LINES, reportedPicture, type Expected, type LogLine } from './serialLog.ts'
import { findScreen, readLog, screenAddress, sendToScreen, WifiError, type ScreenInfo } from './wifi.ts'

/**
 * Sending to the screen and reading its log, all over Wi-Fi. The website's USB route (esptool-js,
 * Improv Serial, the serial log, the board picker, live USB commands) and its Link route (several
 * boards by radio through one plugged in over USB) aren't in the app at all. Sending to several
 * screens goes to each on the Wi-Fi in turn instead (src/flash/screens.ts).
 */
export type FlashState =
  | { phase: 'idle' }
  | { phase: 'preparing' }
  /** `index` of `count` screens, going to `to` now. */
  | { phase: 'sending'; fraction: number; to: string; index: number; count: number }
  /** `to`: the screens that took it; `failed`: the ones that didn't, and why. */
  | { phase: 'done'; to: string[]; failed: Array<{ name: string; why: string }> }
  | { phase: 'error'; problem: FlashProblem; detail?: string }

/** The pieces that talk to the outside world, swappable in tests. */
export type FlashDriver = {
  findScreen: typeof findScreen
  readLog: typeof readLog
  sendToScreen: typeof sendToScreen
  prepareDeviceAsset: typeof prepareDeviceAsset
}

export const nativeDriver: FlashDriver = { findScreen, readLog, sendToScreen, prepareDeviceAsset }

let activeDriver = nativeDriver

/** Tests swap in a fake; pass nothing to restore the real one. */
export function setFlashDriver(next?: FlashDriver) {
  activeDriver = next ?? nativeDriver
}

/** Finding the screen on the Wi-Fi from its name or address. */
export type ConnectState =
  | { status: 'idle' }
  | { status: 'checking'; url: string }
  | { status: 'failed'; url: string | null; problem: 'bad-address' | 'unreachable' | 'other-screen'; detail?: string }

/**
 * Reading the screen's log: 'on' while it answers, 'failed' after misses in a row (it keeps
 * trying, more slowly), 'off' when stopped.
 */
export type WifiLogState = 'off' | 'on' | 'failed'

/** How often the log is read, how many misses in a row count as failed, and the slower retry. */
export const WIFI_LOG_EVERY_MS = 1000
export const WIFI_LOG_MISSES = 3
export const WIFI_LOG_RETRY_MS = 5000

export function busy(state: FlashState): boolean {
  return state.phase === 'preparing' || state.phase === 'sending'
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
  /** False on pages that show no log, so they don't read one. */
  readsLog?: boolean
}

export function useFlash({ screen, budget, source, identity, brightness, readsLog = true }: Options) {
  const [state, setState] = useState<FlashState>({ phase: 'idle' })
  const [device, setDevice] = useState<KnownDevice | null>(() => readKnownDevice())
  const [info, setInfo] = useState<ScreenInfo | null>(null)
  const [log, setLog] = useState<LogLine[]>([])
  const [expected, setExpected] = useState<Expected | null>(null)
  const [connect, setConnect] = useState<ConnectState>({ status: 'idle' })
  const [wifiLog, setWifiLog] = useState<WifiLogState>('off')
  const [lastHeard, setLastHeard] = useState<number | null>(null)
  const wifiLogRun = useRef(0) // bumped to stop the current reading loop
  const paused = useRef(false) // while it is on its way: the screen serves one request at a time
  const [onScreen, setOnScreenState] = useState<OnScreen | null>(() => readOnScreen())
  /** What is being sent, until it is on the screen. */
  const pending = useRef<OnScreen | null>(null)
  const running = useRef(false)

  const addLog = useCallback((from: LogLine['source'], lines: string[]) => {
    if (lines.length) setLog((all) => [...all, ...lines.map((text) => ({ source: from, text }))].slice(-MAX_LOG_LINES))
  }, [])

  const setOnScreen = useCallback((value: OnScreen | null) => {
    saveOnScreen(value)
    setOnScreenState(value)
  }, [])

  // The screen's own log has the final say: it reports the CRC of what it stored.
  useEffect(() => {
    const reported = reportedPicture(log)
    if (!reported) return
    setOnScreenState((current) => {
      const next = reconcileOnScreen(current, pending.current, reported)
      if (next !== current) saveOnScreen(next)
      return next
    })
  }, [log])

  const stopWifiLog = useCallback(() => {
    wifiLogRun.current++
    setWifiLog('off')
  }, [])

  /**
   * Reads the screen's log every second: first what it still holds (about its last 100 lines),
   * then each new line. After a few misses in a row it says so and tries every 5 seconds.
   */
  const startWifiLog = useCallback(
    (known: KnownDevice | null = readKnownDevice()) => {
      if (!known) return
      const run = ++wifiLogRun.current
      const lines = new LineBuffer()
      let since = 0
      let misses = 0
      setLog([])
      setWifiLog('on')
      const step = async () => {
        if (run !== wifiLogRun.current) return
        if (paused.current) {
          setTimeout(() => void step(), WIFI_LOG_EVERY_MS)
          return
        }
        let wait = WIFI_LOG_EVERY_MS
        try {
          const chunk = await activeDriver.readLog(known, since)
          if (run !== wifiLogRun.current) return
          if (since > 0 && chunk.start > since) {
            addLog('note', ['Some lines were missed: the screen only keeps its last 8 KB of log.'])
          } else if (since > 0 && chunk.start < since) {
            addLog('note', ['The screen started its log again from the beginning: it restarted.'])
          }
          addLog('board', lines.push(chunk.text))
          since = chunk.next
          if (misses >= WIFI_LOG_MISSES) addLog('note', ['The screen answers again.'])
          misses = 0
          setWifiLog('on')
          setLastHeard(Date.now())
        } catch {
          if (run !== wifiLogRun.current) return
          if (++misses === WIFI_LOG_MISSES) {
            setWifiLog('failed')
            addLog('note', [`No answer ${WIFI_LOG_MISSES} times in a row; trying every ${WIFI_LOG_RETRY_MS / 1000} s.`])
          }
          if (misses >= WIFI_LOG_MISSES) wait = WIFI_LOG_RETRY_MS
        }
        setTimeout(() => void step(), wait)
      }
      void step()
    },
    [addLog],
  )

  // Reads the log of the screen this app already knows from the start, and stops when the page goes.
  useEffect(() => {
    const known = readKnownDevice()
    if (known && readsLog) startWifiLog(known)
    return () => {
      wifiLogRun.current++
    }
  }, [startWifiLog, readsLog])

  /** The screen accepted it, so its CRC matched. */
  function markSent() {
    if (pending.current) setOnScreen(pending.current)
  }

  const remember = useCallback(
    (urls: string[], found?: ScreenInfo) => {
      const known = deviceFromUrls(urls)
      if (known) {
        saveKnownDevice(known)
        setDevice(known)
        rememberScreen(known, found?.hostname ?? nameFor(known))
        addAppLog('app', `sends go to ${known.url}${known.localUrl && known.localUrl !== known.url ? ` (also ${known.localUrl})` : ''}`)
        if (readsLog) startWifiLog(known)
      }
      return known
    },
    [startWifiLog, readsLog],
  )

  async function prepareImage(): Promise<Uint8Array> {
    const asset = await activeDriver.prepareDeviceAsset(await source(), screen, budget)
    const image = packMediaImage(asset.kind, asset.bytes, screen, brightness)
    const header = readMediaHeader(image)
    if (header) {
      setExpected({ crc32: header.crc32, length: header.length })
      const which = identity()
      pending.current = { item: which?.item ?? null, version: which?.version ?? '', crc32: header.crc32, length: header.length }
      addAppLog(
        'app',
        `made ${header.kind} for the screen: ${asset.bytes.length} bytes${asset.strength ? ` (${asset.strength} compression)` : ''}` +
          `${brightness !== undefined ? `, brightness ${brightness}%` : ''}, CRC 0x${header.crc32.toString(16).padStart(8, '0')}`,
      )
    }
    return image
  }

  /** Sends to each screen it goes to, the one whose log is read first. */
  async function sendWirelessly(known: KnownDevice) {
    const targets = sendTargets(known)
    setState({ phase: 'preparing' })
    let image: Uint8Array
    try {
      image = await prepareImage()
    } catch (error) {
      setState({ phase: 'error', ...problemFor(error) })
      addAppLog('app', `couldn't make it: ${error instanceof Error ? error.message : String(error)}`, 'error')
      return
    }
    const sent: string[] = []
    const failed: Array<{ name: string; why: string }> = []
    let firstError: unknown = null
    paused.current = true
    for (const [index, target] of targets.entries()) {
      const name = target.name
      try {
        setState({ phase: 'sending', fraction: 0, to: name, index, count: targets.length })
        const done = await activeDriver.sendToScreen(target, image, screen, (fraction) =>
          setState({ phase: 'sending', fraction, to: name, index, count: targets.length }),
        )
        sent.push(name)
        if (target.url === known.url) {
          markSent()
          setInfo(done.info)
        }
        addAppLog('app', `${name} took it (its CRC matched): ${image.length} bytes to ${done.base}`)
      } catch (error) {
        firstError ??= error
        failed.push({ name, why: error instanceof Error ? error.message : String(error) })
        addAppLog('app', `sending to ${name} failed: ${error instanceof Error ? error.message : String(error)}`, 'error')
      }
    }
    paused.current = false
    if (sent.length) setState({ phase: 'done', to: sent, failed })
    else setState({ phase: 'error', ...problemFor(firstError) })
    if (readsLog && wifiLog === 'off') startWifiLog(known)
  }

  function run(task: () => Promise<void>) {
    if (running.current) return
    running.current = true
    void task().finally(() => {
      running.current = false
    })
  }

  function startWifi() {
    const known = readKnownDevice()
    if (known) run(() => sendWirelessly(known))
  }

  /** Finds the screen from what was typed, checks it's there (GET /info), and uses it from now on. */
  async function connectScreen(input: string) {
    const url = screenAddress(input)
    if (!url) {
      setConnect({ status: 'failed', url: null, problem: 'bad-address' })
      return
    }
    setConnect({ status: 'checking', url })
    try {
      const found = await activeDriver.findScreen(url, screen)
      setInfo(found.info)
      remember([found.url, ...(found.localUrl ? [found.localUrl] : [])], found.info)
      setConnect({ status: 'idle' })
    } catch (error) {
      const problem = error instanceof WifiError && error.problem === 'other-screen' ? 'other-screen' : 'unreachable'
      setConnect({ status: 'failed', url, problem, detail: error instanceof Error ? error.message : undefined })
    }
  }

  /** Asks the known screen for GET /info again. */
  async function checkScreen() {
    const known = readKnownDevice()
    if (!known) return
    setConnect({ status: 'checking', url: known.url })
    for (const url of [known.url, known.localUrl].filter((value): value is string => Boolean(value))) {
      try {
        const found = await activeDriver.findScreen(url, screen)
        setInfo(found.info)
        setConnect({ status: 'idle' })
        return
      } catch (error) {
        setConnect({
          status: 'failed',
          url,
          problem: error instanceof WifiError && error.problem === 'other-screen' ? 'other-screen' : 'unreachable',
          detail: error instanceof Error ? error.message : undefined,
        })
      }
    }
  }

  /** Forgets the screen, to connect to another. */
  function forgetScreen() {
    const known = readKnownDevice()
    stopWifiLog()
    saveKnownDevice(null)
    if (known) forgetSavedScreen(known.url)
    setDevice(null)
    setInfo(null)
    setConnect({ status: 'idle' })
    addAppLog('app', 'forgot the screen')
  }

  /** Clears a finished or failed send's message. */
  const dismiss = useCallback(() => {
    setState((current) => (current.phase === 'done' || current.phase === 'error' ? { phase: 'idle' } : current))
  }, [])

  return {
    state,
    device,
    info,
    log,
    expected,
    onScreen,
    startWifi,
    dismiss,
    wifiLog,
    lastHeard,
    startWifiLog: () => startWifiLog(),
    stopWifiLog,
    clearLog: () => setLog([]),
    connect,
    connectScreen: (input: string) => void connectScreen(input),
    checkScreen: () => void checkScreen(),
    forgetScreen,
    /** Sends over Wi-Fi go to the screen at these addresses (found, set up, or from its log). */
    useScreen: (url: string, localUrl: string | null, found?: ScreenInfo) => {
      if (found) setInfo(found)
      remember([url, ...(localUrl ? [localUrl] : [])], found)
    },
  }
}
