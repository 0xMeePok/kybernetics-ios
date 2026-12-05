import { useCallback, useEffect, useRef, useState } from 'react'
import { callAndroid } from '../native/android.ts'
import { addAppLog } from '../native/appLog.ts'
import { screenRequest } from '../native/http.ts'

/**
 * Setting up a screen's Wi-Fi from the app. A screen with no Wi-Fi saved (or after 6 failed
 * tries on the saved one) opens an open hotspot called ESPER-XXXXXX and answers at
 * 192.168.4.1 (firmware/main/network.c). The person joins that hotspot in the system's Wi-Fi
 * settings; then the app asks the screen to scan, sends the network name and password, and
 * reads back how joining went. Same routes as the screen's own setup page (setup.html):
 *
 *   GET  /status   {"setup":true,"hotspot":"ESPER-…","state":"idle|joining|joined|failed",
 *                   "ssid":"…","problem":"wrong password","url":"http://…/","local":"http://….local/"}
 *   GET  /scan     [{"ssid":"…","rssi":-48,"locked":true}, …], strongest first
 *   POST /wifi     ssid=…&password=… (form-encoded), answers 202 while it joins
 */

export const SETUP_ADDRESS = '192.168.4.1'

export type SetupStatus = {
  setup: boolean
  hotspot: string
  state: 'idle' | 'joining' | 'joined' | 'failed'
  ssid: string
  problem: string
  url: string
  local: string
}

export type WifiNetwork = { ssid: string; rssi: number; locked: boolean }

/** "192.168.4.1" or "10.0.2.2:8080" → "http://192.168.4.1/". */
export function setupBase(address: string): string | null {
  const text = address.trim()
  if (!text) return null
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`)
    return url.protocol === 'http:' ? `${url.origin}/` : null
  } catch {
    return null
  }
}

function parse<T>(body: string, what: string): T {
  try {
    return JSON.parse(body) as T
  } catch {
    throw new Error(`The screen's ${what} answer wasn't JSON.`)
  }
}

export async function setupStatus(base: string): Promise<SetupStatus> {
  const response = await screenRequest({ url: `${base}status`, timeoutMs: 6000 })
  if (response.status !== 200) throw new Error(`GET /status answered ${response.status}.`)
  return parse<SetupStatus>(response.body, '/status')
}

export async function scanNetworks(base: string): Promise<WifiNetwork[]> {
  // A scan takes the screen a few seconds.
  const response = await screenRequest({ url: `${base}scan`, timeoutMs: 20000 })
  if (response.status !== 200) throw new Error(`GET /scan answered ${response.status}.`)
  const found = parse<WifiNetwork[]>(response.body, '/scan')
  return Array.isArray(found) ? found.filter((net) => typeof net?.ssid === 'string') : []
}

/** Sends the details. The screen answers 202 and joins in the background. */
export async function sendWifiDetails(base: string, ssid: string, password: string): Promise<void> {
  const body = `ssid=${encodeURIComponent(ssid)}&password=${encodeURIComponent(password)}`
  const response = await screenRequest({
    method: 'POST',
    url: `${base}wifi`,
    body,
    contentType: 'application/x-www-form-urlencoded',
    timeoutMs: 10000,
  })
  if (response.status === 202) return
  let message = ''
  try {
    message = (JSON.parse(response.body) as { message?: string }).message ?? ''
  } catch {
    // Not JSON: just say what it answered.
  }
  throw new Error(message || `The screen answered ${response.status} ${response.statusText}.`)
}

/** Why joining failed, in the same words as the screen's own setup page. */
export function problemWords(problem: string, ssid: string): string {
  const words: Record<string, string> = {
    'wrong password': `The password for ${ssid} was wrong. Check it (Show password helps) and try again.`,
    'network not found (out of range, or 5 GHz only)': `Your screen can’t see ${ssid}. It may be too far from the router, or 5 GHz only: the screen needs 2.4 GHz.`,
    "the router didn't answer": `${ssid} didn’t answer. Move the screen closer to the router and try again.`,
  }
  return words[problem] ?? `Your screen couldn’t join ${ssid}${problem ? ` (${problem})` : ''}. Check the name and password, and that it is a 2.4 GHz network.`
}

export type JoinState =
  | { phase: 'idle' }
  | { phase: 'sending'; ssid: string }
  /** `waiting` when the last status check got no answer (the screen's radio is busy joining). */
  | { phase: 'joining'; ssid: string; waiting: boolean }
  | { phase: 'joined'; ssid: string; url: string; localUrl: string | null }
  | { phase: 'failed'; ssid: string; problem: string }
  | { phase: 'error'; message: string }

export type ScanState =
  | { phase: 'idle' }
  | { phase: 'scanning' }
  | { phase: 'done'; networks: WifiNetwork[] }
  | { phase: 'error'; message: string }

/** How often /status is asked while joining, and when to give up. */
const POLL_MS = 1000
const GIVE_UP_MS = 60000

export type SetupDriver = {
  setupStatus: typeof setupStatus
  scanNetworks: typeof scanNetworks
  sendWifiDetails: typeof sendWifiDetails
}

const realDriver: SetupDriver = { setupStatus, scanNetworks, sendWifiDetails }
let driver = realDriver

/** Tests swap in a fake; pass nothing to restore the real one. */
export function setSetupDriver(next?: SetupDriver) {
  driver = next ?? realDriver
}

/** The Wi-Fi setup flow. `onJoined` gets the screen's new addresses on the home Wi-Fi. */
export function useSetup(onJoined: (url: string, localUrl: string | null) => void) {
  const [address, setAddress] = useState(SETUP_ADDRESS)
  const [status, setStatus] = useState<SetupStatus | null>(null)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [scan, setScan] = useState<ScanState>({ phase: 'idle' })
  const [join, setJoin] = useState<JoinState>({ phase: 'idle' })
  const run = useRef(0) // bumped to stop polling
  const joinedRef = useRef(onJoined)
  joinedRef.current = onJoined

  useEffect(
    () => () => {
      run.current++
    },
    [],
  )

  const base = setupBase(address)

  /** On Android, makes sure requests go over the hotspot even though it has no internet. */
  function bindWifi() {
    const bound = callAndroid((bridge) => bridge.bindToWifi(true))
    if (bound) addAppLog('wifi', bound.ok ? `requests go over Wi-Fi: ${bound.detail ?? ''}` : `couldn't bind to Wi-Fi: ${bound.detail}`, bound.ok ? 'info' : 'warn')
  }

  const check = useCallback(async () => {
    if (!base) return
    bindWifi()
    setChecking(true)
    setStatusError(null)
    try {
      const found = await driver.setupStatus(base)
      setStatus(found)
      addAppLog('wifi', found.setup ? `${found.hotspot} is in set-up mode` : `${found.hotspot} isn't in set-up mode (on Wi-Fi at ${found.url || '?'})`)
    } catch (error) {
      setStatus(null)
      setStatusError(error instanceof Error ? error.message : String(error))
    } finally {
      setChecking(false)
    }
  }, [base])

  const findNetworks = useCallback(async () => {
    if (!base) return
    bindWifi()
    setScan({ phase: 'scanning' })
    try {
      const networks = await driver.scanNetworks(base)
      setScan({ phase: 'done', networks })
      addAppLog('wifi', `the screen sees ${networks.length} network${networks.length === 1 ? '' : 's'}: ${networks.map((n) => n.ssid).join(', ') || 'none'}`)
      if (!status) void check()
    } catch (error) {
      setScan({ phase: 'error', message: error instanceof Error ? error.message : String(error) })
    }
  }, [base, check, status])

  async function poll(id: number, ssid: string, started: number) {
    if (id !== run.current || !base) return
    let next: SetupStatus | null = null
    try {
      next = await driver.setupStatus(base)
    } catch {
      next = null
    }
    if (id !== run.current) return
    if (next) setStatus(next)
    if (next?.state === 'joined') {
      const localUrl = next.local || null
      setJoin({ phase: 'joined', ssid: next.ssid || ssid, url: next.url, localUrl })
      addAppLog('wifi', `the screen joined ${next.ssid || ssid}: ${next.url} (also ${localUrl ?? 'no .local name'})`)
      if (next.url) joinedRef.current(next.url, localUrl)
      return
    }
    if (next?.state === 'failed') {
      setJoin({ phase: 'failed', ssid: next.ssid || ssid, problem: next.problem })
      addAppLog('wifi', `the screen couldn't join ${next.ssid || ssid}: ${next.problem || 'no reason given'}`, 'warn')
      return
    }
    if (Date.now() - started > GIVE_UP_MS) {
      setJoin({ phase: 'error', message: 'The screen stopped answering. Rejoin its ESPER Wi-Fi and press “Check set-up mode”.' })
      return
    }
    // Joining moves the screen's radio to the router's channel, which can drop this device off
    // the hotspot for a moment; keep asking.
    setJoin({ phase: 'joining', ssid, waiting: next === null })
    setTimeout(() => void poll(id, ssid, started), POLL_MS)
  }

  const joinNetwork = useCallback(
    async (ssid: string, password: string) => {
      if (!base || !ssid) return
      bindWifi()
      const id = ++run.current
      setJoin({ phase: 'sending', ssid })
      try {
        await driver.sendWifiDetails(base, ssid, password)
        addAppLog('wifi', `sent the Wi-Fi name “${ssid}” and a ${password.length}-character password to the screen`)
      } catch (error) {
        if (id === run.current) setJoin({ phase: 'error', message: error instanceof Error ? error.message : String(error) })
        return
      }
      void poll(id, ssid, Date.now())
    },
    // poll only reads refs and the current base
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [base],
  )

  const reset = useCallback(() => {
    run.current++
    setJoin({ phase: 'idle' })
  }, [])

  return { address, setAddress, base, status, statusError, checking, check, scan, findNetworks, join, joinNetwork, reset }
}
