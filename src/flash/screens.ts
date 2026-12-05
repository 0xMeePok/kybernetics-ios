import { useSyncExternalStore } from 'react'
import { readKnownDevice, type KnownDevice } from './deviceStore.ts'

/**
 * Every screen this app has used on the Wi-Fi, newest first, and which of them a send goes to.
 * This is the app's way of sending to several boards at once: the website does it by radio through
 * a board plugged in over USB (Link), which a Wi-Fi app can't use, so the app sends to each
 * screen on the Wi-Fi in turn instead.
 *
 * The screen in deviceStore.ts (the one whose log is read) is always one of these.
 */
export type SavedScreen = KnownDevice & {
  /** Its name, like esper-49f5c0, or its address before it has said. */
  name: string
}

export const SCREENS_STORAGE_KEY = 'kybernetics:screens'
export const SEND_TO_STORAGE_KEY = 'kybernetics:send-to'
const MOST = 8

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage off: the list lasts until the app closes.
  }
}

function isScreen(value: unknown): value is SavedScreen {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.url === 'string' && /^http:\/\//.test(record.url) && typeof record.name === 'string'
}

type State = { screens: SavedScreen[]; sendTo: string[] }

let state: State = load()
const listeners = new Set<() => void>()

function load(): State {
  const screens = read<unknown[]>(SCREENS_STORAGE_KEY, []).filter(isScreen).slice(0, MOST)
  const sendTo = read<unknown[]>(SEND_TO_STORAGE_KEY, []).filter((url): url is string => typeof url === 'string')
  return { screens, sendTo }
}

function set(next: State) {
  state = next
  write(SCREENS_STORAGE_KEY, next.screens)
  write(SEND_TO_STORAGE_KEY, next.sendTo)
  listeners.forEach((listener) => listener())
}

/** Reads storage again (tests clear it between runs). */
export function reloadScreens() {
  state = load()
  listeners.forEach((listener) => listener())
}

export function nameFor(device: KnownDevice): string {
  const local = device.localUrl?.match(/^http:\/\/([^.:/]+)\.local/)
  if (local) return local[1]!
  try {
    return new URL(device.url).host
  } catch {
    return device.url
  }
}

/** Adds or refreshes a screen (newest first); a new one is also sent to. */
export function rememberScreen(device: KnownDevice, name = nameFor(device)) {
  const others = state.screens.filter((screen) => screen.url !== device.url && !(device.localUrl && screen.localUrl === device.localUrl))
  const screens = [{ ...device, name }, ...others].slice(0, MOST)
  const known = new Set(screens.map((screen) => screen.url))
  const sendTo = [...new Set([device.url, ...state.sendTo])].filter((url) => known.has(url))
  set({ screens, sendTo })
}

export function forgetSavedScreen(url: string) {
  set({ screens: state.screens.filter((screen) => screen.url !== url), sendTo: state.sendTo.filter((each) => each !== url) })
}

export function toggleSendTo(url: string) {
  const on = state.sendTo.includes(url)
  set({ ...state, sendTo: on ? state.sendTo.filter((each) => each !== url) : [...state.sendTo, url] })
}

/**
 * Where a send goes: the screens ticked under "Send to", the current one first; just the current
 * one when nothing else is ticked (or there's only one).
 */
export function sendTargets(current: KnownDevice | null = readKnownDevice()): SavedScreen[] {
  const ticked = state.screens.filter((screen) => state.sendTo.includes(screen.url))
  if (!current) return ticked
  // The current screen under its saved name, if it has one.
  const self: SavedScreen = state.screens.find((screen) => screen.url === current.url) ?? { ...current, name: nameFor(current) }
  const rest = ticked.filter((screen) => screen.url !== current.url)
  const withCurrent = state.sendTo.includes(current.url) || ticked.length === 0 ? [self, ...rest] : rest
  return withCurrent.length ? withCurrent : [self]
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const snapshot = () => state

export function useScreens(): State {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
