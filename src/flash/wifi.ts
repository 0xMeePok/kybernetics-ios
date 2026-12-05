import type { Size } from '../crop.ts'
import { header, screenRequest, ScreenRequestError } from '../native/http.ts'
import type { KnownDevice } from './deviceStore.ts'
import { readMediaHeader, type MediaKind } from './mediaImage.ts'

/**
 * Talking to the screen over Wi-Fi, through the app's native HTTP (src/native/http.ts). The
 * screen's routes are in esper-magician/firmware/main/web.c (firmware 1.4.0):
 *
 *   GET  /info            firmware, version, hostname, screen size, capacity
 *   POST /media           the 4 KB header + JPEG or GIF; {"ok":true} only if the CRC matches
 *   GET  /log?since=N     the last 8 KB of log, with X-Log-Start and X-Log-Next
 *
 * The website needed Chrome's Local Network Access or a pop-up of the screen's own page to
 * reach plain http from https. The app doesn't: it isn't a web page.
 */

export type WifiProblem = 'unreachable' | 'other-screen' | 'failed'

export class WifiError extends Error {
  readonly problem: WifiProblem
  constructor(problem: WifiProblem, detail?: string) {
    super(detail ?? problem)
    this.problem = problem
  }
}

export type ScreenInfo = {
  firmware?: string
  version?: string
  hostname?: string
  screen?: Size
  /** Bytes in the screen's media partition, header included. */
  capacity?: number
}

/** GET /info at one address. Throws ScreenRequestError, or WifiError when the answer isn't a screen's. */
export async function askInfo(base: string, timeoutMs = 6000): Promise<ScreenInfo> {
  const response = await screenRequest({ url: `${base}info`, timeoutMs })
  if (response.status !== 200) throw new WifiError('unreachable', `GET /info answered ${response.status}`)
  try {
    const info = JSON.parse(response.body) as ScreenInfo
    if (typeof info !== 'object' || info === null) throw new Error('not an object')
    return info
  } catch {
    throw new WifiError('unreachable', "that address answered, but not like an ESPER screen (GET /info isn't JSON)")
  }
}

/** "1.5.0" before "1.6.0". */
export function olderVersion(version: string, than: string): boolean {
  const a = version.split('.').map((part) => Number.parseInt(part, 10) || 0)
  const b = than.split('.').map((part) => Number.parseInt(part, 10) || 0)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0)
  }
  return false
}

/**
 * The first player that shows each kind (firmware/main/media_format.h, from the firmware's
 * history). An older one says the picture header is damaged and shows its test card.
 */
export const PLAYER_FOR: Record<MediaKind, string> = {
  jpeg: '1.0.0',
  gif: '1.0.0',
  scene: '1.6.0',
  shots: '1.7.0',
  clock: '1.8.0',
  near: '1.10.0',
  guess: '1.13.0',
  bottle: '1.17.0',
}

const KIND_WORDS: Record<MediaKind, string> = {
  jpeg: 'pictures',
  gif: 'GIFs',
  scene: 'text designs',
  shots: 'the shot counter',
  clock: 'the clock',
  near: 'the proximity screen',
  guess: 'Forehead',
  bottle: 'Spin the Bottle',
}

/** Says, before sending, when the screen's player is too old for what this is. */
export function checkPlayer(image: Uint8Array, version: string | undefined) {
  const kind = readMediaHeader(image)?.kind
  if (!kind || !version || !olderVersion(version, PLAYER_FOR[kind])) return
  throw new WifiError(
    'failed',
    `Your screen's player (${version}) is too old for ${KIND_WORDS[kind]}: it needs ${PLAYER_FOR[kind]} or newer, built with Wi-Fi on. ` +
      "Players from 1.6.1 on have Wi-Fi off unless they are built with it (ESPER_WIFI), and updating a player takes USB.",
  )
}

const sameScreen = (info: ScreenInfo, screen: Size) =>
  !info.screen || (info.screen.width === screen.width && info.screen.height === screen.height)

export type LogChunk = { text: string; start: number; next: number }

/**
 * Reads the screen's log written since `since` (a running byte count). `start` is where the text
 * really begins: later than `since` when older lines were overwritten, and earlier when the
 * screen restarted and began counting again.
 */
export async function readLog(device: KnownDevice, since: number, timeoutMs = 6000): Promise<LogChunk> {
  const urls = [device.url, device.localUrl].filter((url): url is string => Boolean(url))
  let reason = 'no address'
  for (const base of urls) {
    try {
      const response = await screenRequest({ url: `${base}log?since=${since}`, timeoutMs })
      const start = Number(header(response, 'X-Log-Start'))
      const next = Number(header(response, 'X-Log-Next'))
      if (response.status !== 200 || header(response, 'X-Log-Next') === null || !Number.isFinite(start) || !Number.isFinite(next)) {
        reason = response.status === 404 ? 'no /log here (firmware older than 1.4.0?)' : `answered ${response.status}`
        continue
      }
      return { text: response.body, start, next }
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error)
    }
  }
  throw new WifiError('unreachable', reason)
}

/** The six hex digits in ESPER-49F5C0 or esper-49f5c0.local. */
const CODE = /^esper-([0-9a-f]{6})(?:\.local)?\.?\/?$/i

/** The address inside a `?screen=` link, like the one the screen's setup page shows. */
function linkedScreen(text: string): string | null {
  if (!/[?&]screen=/.test(text)) return null
  const query = text.slice(text.indexOf('?') + 1).split('#')[0]!
  try {
    return new URLSearchParams(query).get('screen')
  } catch {
    return null
  }
}

/**
 * Turns what someone types into the screen's address: its hotspot name ("ESPER-49F5C0", which is
 * also its name on the Wi-Fi), "esper-49f5c0.local", an IP address (with a port, for the mock
 * screen), a full http address, or a `?screen=` link from the setup page.
 */
export function screenAddress(input: string): string | null {
  const text = input.trim()
  if (!text) return null
  const linked = linkedScreen(text)
  if (linked !== null) return linked.trim() && !linkedScreen(linked) ? screenAddress(linked) : null
  const code = text.match(CODE)
  if (code) return `http://esper-${code[1]!.toLowerCase()}.local/`
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`
  try {
    const url = new URL(withScheme)
    // The screen only speaks plain http on the local network.
    if (url.protocol !== 'http:' || !url.hostname) return null
    return `${url.origin}/`
  } catch {
    return null
  }
}

/** Checks there is a screen like this one at `url` (GET /info) before using it. */
export async function findScreen(
  url: string,
  screen: Size,
  timeoutMs = 8000,
): Promise<{ url: string; localUrl: string | null; info: ScreenInfo }> {
  let info: ScreenInfo
  try {
    info = await askInfo(url, timeoutMs)
  } catch (error) {
    if (error instanceof WifiError) throw error
    throw new WifiError('unreachable', error instanceof Error ? error.message : String(error))
  }
  if (!sameScreen(info, screen)) throw new WifiError('other-screen')
  const port = new URL(url).port
  return { url, localUrl: info.hostname ? `http://${info.hostname}.local${port ? `:${port}` : ''}/` : null, info }
}

/**
 * Sends the picture: checks the screen first (GET /info on each known address), then POSTs it.
 * The screen answers OK only once the CRC-32 of what arrived matches the header.
 */
export async function sendToScreen(
  device: KnownDevice,
  image: Uint8Array,
  screen: Size,
  onProgress?: (fraction: number) => void,
): Promise<{ base: string; info: ScreenInfo }> {
  const urls = [device.url, device.localUrl].filter((url): url is string => Boolean(url))
  let base: string | null = null
  let info: ScreenInfo | null = null
  let reason = ''
  for (const url of urls) {
    try {
      info = await askInfo(url)
      base = url
      break
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error)
    }
  }
  if (!base || !info) throw new WifiError('unreachable', reason)
  if (!sameScreen(info, screen)) throw new WifiError('other-screen')
  checkPlayer(image, info.version)
  if (info.capacity && image.length > info.capacity) {
    throw new WifiError('failed', `That's ${image.length} bytes; this screen holds ${info.capacity}.`)
  }

  let reply: { ok?: boolean; message?: string } = {}
  try {
    const response = await screenRequest({
      method: 'POST',
      url: `${base}media`,
      body: image,
      contentType: 'application/octet-stream',
      // About 20 KB/s at worst, plus time to check the CRC.
      timeoutMs: 30000 + Math.round(image.length / 20),
      onProgress: (sent, total) => onProgress?.(total ? sent / total : 0),
    })
    try {
      reply = JSON.parse(response.body) as typeof reply
    } catch {
      reply = {}
    }
    if (response.status === 200 && reply.ok) return { base, info }
    throw new WifiError('failed', reply.message || `The screen answered ${response.status} ${response.statusText}.`)
  } catch (error) {
    if (error instanceof WifiError) throw error
    const why = error instanceof ScreenRequestError ? error.message : String(error)
    throw new WifiError('failed', `The picture didn't reach your screen (${why}). Check it's still on the Wi-Fi, then try again.`)
  }
}
