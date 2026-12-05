/**
 * The Android-only bridge that MainActivity.kt adds to the page as `window.EsperAndroid`.
 * Every method returns a JSON string. It is null everywhere else.
 */
type Bridge = {
  /** Wi-Fi and network state: { wifi, validated, bound, network, ssid, ip, multicast, nearbyWifi, sdk } */
  status(): string
  /** Holds a Wi-Fi MulticastLock while on (mDNS answers are dropped without one). */
  multicastLock(on: boolean): string
  /** Sends this app's traffic over Wi-Fi even when that Wi-Fi has no internet (the screen's hotspot). */
  bindToWifi(on: boolean): string
  openWifiSettings(): string
  /** Asks for the "Nearby Wi-Fi devices" permission (Android 13 and newer). */
  requestNearbyWifi(): string
  saveToDownloads(name: string, text: string): string
  copyText(text: string): string
  shareText(title: string, text: string): string
  /** The smoke-test plan passed as the "autotest" intent extra, if any (src/native/autotest.ts). */
  autotest(): string
}

declare global {
  interface Window {
    EsperAndroid?: Bridge
  }
}

export type AndroidResult = { ok: boolean; detail?: string; path?: string; [key: string]: unknown }

export function androidBridge(): Bridge | null {
  return typeof window !== 'undefined' ? (window.EsperAndroid ?? null) : null
}

export const ON_ANDROID = androidBridge() !== null

/** Calls the bridge and reads its JSON answer. Null when there is no bridge. */
export function callAndroid(call: (bridge: Bridge) => string): AndroidResult | null {
  const bridge = androidBridge()
  if (!bridge) return null
  try {
    return JSON.parse(call(bridge)) as AndroidResult
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) }
  }
}

/** Network events from Android (Wi-Fi up/down, binding), as `esper-android` window events. */
export type AndroidEvent = { type: string; text: string; level?: 'info' | 'warn' | 'error' }

export function onAndroidEvent(handler: (event: AndroidEvent) => void): () => void {
  const listener = (event: Event) => handler((event as CustomEvent<AndroidEvent>).detail)
  window.addEventListener('esper-android', listener)
  return () => window.removeEventListener('esper-android', listener)
}
