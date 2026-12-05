/**
 * The app's native side: Rust (src-tauri/src) and, on Android, the Kotlin bridge in
 * MainActivity.kt. Outside the app (tests, `npm run dev` in a browser) IN_APP is false.
 */
import { Channel, invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export const IN_APP = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

export { Channel, invoke, listen, type UnlistenFn }

export type PlatformInfo = { os: string; arch: string; appVersion: string; logDir: string | null }

let platform: PlatformInfo | null = null

/** Which platform the app runs on, for the header and the log. */
export async function platformInfo(): Promise<PlatformInfo> {
  if (platform) return platform
  platform = IN_APP
    ? await invoke<PlatformInfo>('platform_info')
    : { os: 'browser', arch: '', appVersion: 'dev', logDir: null }
  return platform
}
