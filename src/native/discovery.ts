import { useCallback, useEffect, useRef, useState } from 'react'
import { askInfo, type ScreenInfo } from '../flash/wifi.ts'
import { addAppLog } from './appLog.ts'
import { IOS_PLUGIN, ON_IOS } from './platform.ts'
import { Channel, IN_APP, invoke, listen } from './tauri.ts'

/**
 * Finding screens with Bonjour/mDNS. The player advertises `_http._tcp` as "ESPER screen" on host
 * esper-xxxxxx.local, so every `_http._tcp` service is looked at, the screens are kept, and each
 * is checked with GET /info.
 *
 * - Android (and desktop): Rust browses with mdns-sd (src-tauri/src/discovery.rs); Android holds a
 *   Wi-Fi multicast lock meanwhile (MainActivity.kt).
 * - iOS: raw multicast needs an entitlement Apple must approve, so a Swift plugin browses with
 *   NWBrowser instead (allowed by NSBonjourServices in Info.plist). NWBrowser gives the service's
 *   address, not its host name, so a screen is recognised by its name ("ESPER screen…") and GET /info
 *   supplies its host name.
 */
export type NativeEvent =
  | { kind: 'started'; detail: string }
  | { kind: 'query'; detail: string }
  | { kind: 'found'; name: string }
  | {
      kind: 'resolved'
      name: string
      fullname: string
      /** "esper-49f5c0.local", or "" when the platform doesn't say (iOS). */
      host: string
      port: number
      addresses: string[]
      txt: Array<[string, string]>
      esper: boolean
    }
  | { kind: 'removed'; name: string }
  | { kind: 'stopped'; detail: string }
  | { kind: 'problem'; detail: string }
  | { kind: 'network'; detail: string }

const iosListeners = new Set<(event: NativeEvent) => void>()

export async function startDiscovery(): Promise<void> {
  if (!IN_APP) return
  if (ON_IOS) {
    // Events come back on a channel, the same shape as the Rust side's.
    const events = new Channel<NativeEvent>()
    events.onmessage = (event) => iosListeners.forEach((listener) => listener(event))
    await invoke(`plugin:${IOS_PLUGIN}|browse_start`, { type: '_http._tcp', onEvent: events })
  } else await invoke('discovery_start')
}

export async function stopDiscovery(): Promise<void> {
  if (!IN_APP) return
  if (ON_IOS) await invoke(`plugin:${IOS_PLUGIN}|browse_stop`).catch(() => {})
  else await invoke('discovery_stop').catch(() => {})
}

/** Every discovery event, from whichever side browses. Returns a way to stop listening. */
export function onDiscovery(handler: (event: NativeEvent) => void): () => void {
  if (!IN_APP) return () => {}
  let stop: (() => void) | null = null
  let gone = false
  const done = (unlisten: () => void) => {
    if (gone) unlisten()
    else stop = unlisten
  }
  if (ON_IOS) {
    iosListeners.add(handler)
    done(() => iosListeners.delete(handler))
  } else {
    void listen<NativeEvent>('discovery', ({ payload }) => handler(payload)).then(done)
  }
  return () => {
    gone = true
    stop?.()
  }
}

export type ScreenCheck = { status: 'checking' } | { status: 'ok'; info: ScreenInfo } | { status: 'failed'; reason: string }

export type FoundScreen = {
  /** Stays the same for one screen across its answers: its host name, or name@address on iOS. */
  key: string
  /** The advertised name, "ESPER screen" (or "ESPER screen (2)" when two share a network). */
  name: string
  /** esper-49f5c0.local; on iOS only once GET /info has said. */
  host: string
  port: number
  addresses: string[]
  url: string
  /** http://esper-49f5c0.local/, once its host name is known. */
  localUrl: string | null
  check: ScreenCheck
}

export type DiscoveryStatus = 'unavailable' | 'off' | 'starting' | 'on' | 'failed'

/** Browsing stops by itself after this long; "Search again" restarts it. */
export const SEARCH_MS = 120000

const withPort = (host: string, port: number) => (port === 80 ? host : `${host}:${port}`)

function addressUrl(address: string, port: number): string {
  const host = address.includes(':') ? `[${address}]` : address
  return `http://${withPort(host, port)}/`
}

export function useDiscovery(autoStart: boolean) {
  const [status, setStatus] = useState<DiscoveryStatus>(IN_APP ? 'off' : 'unavailable')
  const [problem, setProblem] = useState<string | null>(null)
  const [screens, setScreens] = useState<FoundScreen[]>([])
  const [ignored, setIgnored] = useState<string[]>([])
  const stopTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const checked = useRef(new Map<string, string>()) // key → address it was checked at
  // mDNS answers arrive once per network interface; the log says each thing once.
  const said = useRef(new Set<string>())
  const sayOnce = (key: string, text: string) => {
    if (said.current.has(key)) return
    said.current.add(key)
    addAppLog('discovery', text, 'info', false)
  }

  const confirm = useCallback(async (key: string, found: FoundScreen) => {
    const update = (change: Partial<FoundScreen>) =>
      setScreens((all) => all.map((screen) => (screenKey(screen) === key ? { ...screen, ...change } : screen)))
    try {
      const info = await askInfo(found.url, 6000)
      if (info.firmware && !/ESPER player/i.test(info.firmware)) throw new Error(`it's ${info.firmware}, not a screen`)
      const host = found.host || (info.hostname ? `${info.hostname}.local` : '')
      update({ check: { status: 'ok', info }, host, localUrl: host ? `http://${withPort(host, found.port)}/` : null })
      addAppLog('discovery', `confirmed ${host || found.url}: ${info.firmware ?? '?'} ${info.version ?? '?'}, ${info.screen?.width ?? '?'}×${info.screen?.height ?? '?'}`)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      update({ check: { status: 'failed', reason } })
      addAppLog('discovery', `${found.host || found.url} didn't answer GET /info: ${reason}`, 'warn')
    }
  }, [])

  const handle = useCallback(
    (event: NativeEvent) => {
      switch (event.kind) {
        case 'started':
          setStatus('on')
          addAppLog('discovery', event.detail, 'info', false)
          return
        case 'query':
          sayOnce('query', event.detail)
          return
        case 'found':
          sayOnce(`found:${event.name}`, `found “${event.name}”, asking where it is…`)
          return
        case 'resolved': {
          if (!event.esper) {
            sayOnce(`ignored:${event.name}`, `ignored “${event.name}”${event.host ? ` at ${event.host}` : ''}: not a Kybernetics screen`)
            setIgnored((all) => (all.includes(event.name) ? all : [...all, event.name]))
            return
          }
          const ipv4 = event.addresses.filter((address) => !address.includes(':'))
          const best = ipv4[0] ?? event.addresses[0]
          sayOnce(
            `resolved:${event.name}:${event.host}:${event.port}:${event.addresses.join(',')}`,
            `“${event.name}” is ${event.host || 'at'} ${event.host ? `${event.host}:${event.port} at ` : ''}${event.addresses.join(', ') || 'no address yet'}${event.host ? '' : `:${event.port}`}`,
          )
          if (!best) return
          const found: FoundScreen = {
            key: event.host || `${event.name}@${best}`,
            name: event.name,
            host: event.host,
            port: event.port,
            addresses: event.addresses,
            url: addressUrl(best, event.port),
            localUrl: event.host ? `http://${withPort(event.host, event.port)}/` : null,
            check: { status: 'checking' },
          }
          const key = screenKey(found)
          const again = checked.current.get(key) !== found.url
          setScreens((all) => {
            const old = all.find((screen) => screenKey(screen) === key)
            const next = old && !again ? { ...found, check: old.check, host: old.host || found.host, localUrl: old.localUrl ?? found.localUrl } : found
            return old ? all.map((screen) => (screenKey(screen) === key ? next : screen)) : [...all, next]
          })
          if (again) {
            checked.current.set(key, found.url)
            void confirm(key, found)
          }
          return
        }
        case 'removed':
          said.current.delete(`found:${event.name}`)
          addAppLog('discovery', `“${event.name}” left the network`, 'info', false)
          return
        case 'stopped':
          setStatus('off')
          addAppLog('discovery', event.detail, 'info', false)
          return
        case 'problem':
          setProblem(event.detail)
          addAppLog('discovery', event.detail, 'warn', false)
          return
        case 'network':
          addAppLog('discovery', event.detail, 'info', false)
      }
    },
    // sayOnce only touches a ref
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [confirm],
  )

  useEffect(() => onDiscovery(handle), [handle])

  const stop = useCallback(async () => {
    if (stopTimer.current) clearTimeout(stopTimer.current)
    stopTimer.current = null
    if (!IN_APP) return
    await stopDiscovery()
    setStatus('off')
  }, [])

  const start = useCallback(async () => {
    if (!IN_APP) return
    await stopDiscovery()
    checked.current.clear()
    said.current.clear()
    setScreens([])
    setIgnored([])
    setProblem(null)
    setStatus('starting')
    try {
      await startDiscovery()
      setStatus('on')
      if (stopTimer.current) clearTimeout(stopTimer.current)
      stopTimer.current = setTimeout(() => {
        addAppLog('discovery', `stopped looking after ${SEARCH_MS / 1000} s; press “Search again” to look again`)
        void stop()
      }, SEARCH_MS)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      setStatus('failed')
      setProblem(detail)
      addAppLog('discovery', `couldn't start looking: ${detail}`, 'error')
    }
  }, [stop])

  // Looks while the page is open, and stops when it goes.
  useEffect(() => {
    if (autoStart) void start()
    return () => {
      if (stopTimer.current) clearTimeout(stopTimer.current)
      void stopDiscovery()
    }
    // Only when the page opens.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return { status, problem, screens, ignored, start, stop, recheck: confirm }
}

/** One screen, however many interfaces it answers on. */
function screenKey(screen: { key: string }) {
  return screen.key
}
