import { useSyncExternalStore } from 'react'
import { IN_APP, invoke } from './tauri.ts'

/**
 * The app's own log: every request to the screen (method, address, status, time, bytes, or why
 * it failed), discovery events, Android network events, and what the app did. Separate from the
 * screen's own log, which comes from GET /log.
 */
export type AppLogKind = 'http' | 'discovery' | 'wifi' | 'app'
export type AppLogLevel = 'info' | 'warn' | 'error'
export type AppLogEntry = { id: number; at: number; kind: AppLogKind; level: AppLogLevel; text: string }

export const MAX_APP_LOG = 3000

let entries: AppLogEntry[] = []
let nextId = 1
const listeners = new Set<() => void>()

function changed() {
  for (const listener of listeners) listener()
}

/**
 * Adds a line. `mirror` also sends it to the native log (stdout, the log file, `adb logcat`);
 * requests and discovery events are logged natively already, so they pass false.
 */
export function addAppLog(kind: AppLogKind, text: string, level: AppLogLevel = 'info', mirror = true) {
  entries = [...entries, { id: nextId++, at: Date.now(), kind, level, text }].slice(-MAX_APP_LOG)
  changed()
  if (mirror && IN_APP) void invoke('log_line', { level, text: `[${kind}] ${text}` }).catch(() => {})
}

export function clearAppLog() {
  entries = []
  changed()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const snapshot = () => entries

export function useAppLog(): AppLogEntry[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

const pad = (value: number, size = 2) => String(value).padStart(size, '0')

export function timeOf(at: number): string {
  const date = new Date(at)
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
}

const LABEL: Record<AppLogKind, string> = { http: 'HTTP', discovery: 'mDNS', wifi: 'WIFI', app: 'APP ' }

export function formatAppLogLine(entry: AppLogEntry): string {
  const level = entry.level === 'info' ? '' : `${entry.level.toUpperCase()} `
  return `${timeOf(entry.at)}  ${LABEL[entry.kind]}  ${level}${entry.text}`
}

export function formatAppLog(list: AppLogEntry[] = entries): string {
  return list.map(formatAppLogLine).join('\n') + (list.length ? '\n' : '')
}
