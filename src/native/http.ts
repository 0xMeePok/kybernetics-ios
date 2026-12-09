import { addAppLog } from './appLog.ts'
import { Channel, IN_APP, invoke } from './tauri.ts'

/**
 * Requests to the screen. In the app they go through Rust (src-tauri/src/http.rs), not the
 * webview's fetch: the screen serves plain http on the local network, which a webview blocks or
 * needs CORS for. Every request lands in the app log with its status, time and size.
 */
export type ScreenResponse = {
  status: number
  statusText: string
  headers: Array<[string, string]>
  body: string
  elapsedMs: number
  bytesSent: number
  bytesReceived: number
  /** Where a .local name was found, e.g. "192.168.0.16 (mDNS)". */
  resolved: string | null
}

export type ScreenRequestKind = 'timeout' | 'refused' | 'unreachable' | 'dropped' | 'resolve' | 'bad-url' | 'other'

export class ScreenRequestError extends Error {
  readonly kind: ScreenRequestKind
  readonly elapsedMs: number
  constructor(kind: ScreenRequestKind, message: string, elapsedMs: number) {
    super(message)
    this.kind = kind
    this.elapsedMs = elapsedMs
  }
}

export type ScreenRequest = {
  method?: 'GET' | 'POST'
  url: string
  body?: Uint8Array | string
  contentType?: string
  timeoutMs?: number
  /** Upload progress, for pictures. */
  onProgress?: (sent: number, total: number) => void
  /** Leave it out of the app log when it works (the screen's log, read every fraction of a second). Failures are always logged. */
  quiet?: boolean
}

export function header(response: ScreenResponse, name: string): string | null {
  const wanted = name.toLowerCase()
  return response.headers.find(([key]) => key.toLowerCase() === wanted)?.[1] ?? null
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  }
  return btoa(binary)
}

const bytesOf = (body: Uint8Array | string) => (typeof body === 'string' ? new TextEncoder().encode(body) : body)

type NativeError = { kind?: ScreenRequestKind; message?: string; elapsedMs?: number }

async function native(request: ScreenRequest): Promise<ScreenResponse> {
  const progress = new Channel<{ sent: number; total: number }>()
  progress.onmessage = ({ sent, total }) => request.onProgress?.(sent, total)
  try {
    return await invoke<ScreenResponse>('screen_request', {
      request: {
        method: request.method ?? 'GET',
        url: request.url,
        bodyBase64: request.body === undefined ? null : toBase64(bytesOf(request.body)),
        contentType: request.contentType ?? null,
        timeoutMs: request.timeoutMs ?? null,
      },
      onProgress: progress,
    })
  } catch (error) {
    const failure = (typeof error === 'object' && error ? error : { message: String(error) }) as NativeError
    throw new ScreenRequestError(failure.kind ?? 'other', failure.message ?? 'failed', failure.elapsedMs ?? 0)
  }
}

/** Only for `npm run dev` in a browser (the screen answers CORS for localhost). Not used in the app. */
async function browser(request: ScreenRequest): Promise<ScreenResponse> {
  const started = performance.now()
  const body = request.body === undefined ? undefined : bytesOf(request.body)
  try {
    const response = await fetch(request.url, {
      method: request.method ?? 'GET',
      body: body ? body.slice().buffer : undefined,
      headers: request.contentType ? { 'Content-Type': request.contentType } : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(request.timeoutMs ?? 10000),
    })
    const text = await response.text()
    return {
      status: response.status,
      statusText: response.statusText,
      headers: [...response.headers.entries()],
      body: text,
      elapsedMs: Math.round(performance.now() - started),
      bytesSent: body?.length ?? 0,
      bytesReceived: new TextEncoder().encode(text).length,
      resolved: null,
    }
  } catch (error) {
    const timeout = error instanceof DOMException && error.name === 'TimeoutError'
    throw new ScreenRequestError(
      timeout ? 'timeout' : 'other',
      timeout ? 'no answer in time' : `browser fetch failed (${error instanceof Error ? error.message : error})`,
      Math.round(performance.now() - started),
    )
  }
}

const size = (bytes: number) => (bytes < 10240 ? `${bytes} B` : `${(bytes / 1024).toFixed(bytes < 1048576 ? 0 : 1)} KB`)

/** Sends one request to the screen and logs it. Throws ScreenRequestError when there's no answer. */
export async function screenRequest(request: ScreenRequest): Promise<ScreenResponse> {
  const method = request.method ?? 'GET'
  try {
    const response = await (IN_APP ? native(request) : browser(request))
    const sent = response.bytesSent ? `sent ${size(response.bytesSent)}, ` : ''
    const via = response.resolved ? ` · ${new URL(request.url).hostname} = ${response.resolved}` : ''
    if (request.quiet && response.status < 400) return response
    addAppLog(
      'http',
      `${method} ${request.url} → ${response.status} ${response.statusText} · ${sent}got ${size(response.bytesReceived)} · ${response.elapsedMs} ms${via}`,
      response.status >= 400 ? 'warn' : 'info',
      !IN_APP,
    )
    return response
  } catch (error) {
    const failure =
      error instanceof ScreenRequestError ? error : new ScreenRequestError('other', error instanceof Error ? error.message : String(error), 0)
    addAppLog('http', `${method} ${request.url} ✗ ${failure.message} · ${failure.elapsedMs} ms`, 'error', !IN_APP)
    throw failure
  }
}
