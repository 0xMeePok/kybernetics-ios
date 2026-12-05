import { callAndroid } from './android.ts'
import { addAppLog } from './appLog.ts'
import { IOS_PLUGIN, ON_IOS } from './platform.ts'
import { IN_APP, invoke } from './tauri.ts'

/** Copies text to the clipboard: the Android bridge, the Mac's pasteboard, or the browser's. */
export async function copyText(text: string, what: string): Promise<string> {
  try {
    const android = callAndroid((bridge) => bridge.copyText(text))
    if (android) {
      if (!android.ok) throw new Error(android.detail ?? 'copy failed')
    } else if (ON_IOS) {
      await invoke(`plugin:${IOS_PLUGIN}|copy_text`, { text })
    } else if (IN_APP) {
      await invoke('copy_text', { text })
    } else {
      await navigator.clipboard.writeText(text)
    }
    const lines = text ? text.trimEnd().split('\n').length : 0
    addAppLog('app', `copied the ${what} (${lines} lines)`)
    return `Copied ${lines} lines.`
  } catch (error) {
    const message = `Couldn't copy the ${what}: ${error instanceof Error ? error.message : String(error)}`
    addAppLog('app', message, 'error')
    throw new Error(message, { cause: error })
  }
}

export type Exported = { path: string; message: string }

/** "kybernetics-screen-log-2026-11-27-183005.txt" */
export function exportName(what: string, now = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `kybernetics-${what}-${stamp}.txt`
}

/** Saves text to Downloads (Android: through MediaStore; iOS: the app's folder in Files). */
export async function exportText(what: string, text: string): Promise<Exported> {
  const name = exportName(what)
  try {
    let path: string
    const android = callAndroid((bridge) => bridge.saveToDownloads(name, text))
    if (android) {
      if (!android.ok) throw new Error(android.detail ?? 'save failed')
      path = String(android.path ?? `Download/${name}`)
    } else if (IN_APP) {
      path = await invoke<string>('save_text', { name, text })
    } else {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
      link.download = name
      link.click()
      path = name
    }
    addAppLog('app', `saved the ${what.replace('-', ' ')} to ${path}`)
    return { path, message: `Saved to ${path}` }
  } catch (error) {
    const message = `Couldn't save the ${what.replace('-', ' ')}: ${error instanceof Error ? error.message : String(error)}`
    addAppLog('app', message, 'error')
    throw new Error(message, { cause: error })
  }
}

/** Shows a saved file in Finder (macOS only). */
export async function revealFile(path: string) {
  if (IN_APP && !ON_IOS && !callAndroid((bridge) => bridge.status())) await invoke('reveal_path', { path }).catch(() => {})
}

/** The phone's share sheet (Android and iOS), to send a log by mail, Messages, Drive… */
export async function shareText(title: string, text: string): Promise<void> {
  const android = callAndroid((bridge) => bridge.shareText(title, text))
  if (android) {
    if (!android.ok) throw new Error(android.detail ?? 'share failed')
    return
  }
  if (ON_IOS) await invoke(`plugin:${IOS_PLUGIN}|share_text`, { title, text })
}

/** Opens the system's Wi-Fi settings, to join the screen's hotspot. */
export async function openWifiSettings(): Promise<void> {
  const android = callAndroid((bridge) => bridge.openWifiSettings())
  if (android) {
    addAppLog('wifi', android.ok ? 'opened Android Wi-Fi settings' : `couldn't open Wi-Fi settings: ${android.detail}`, android.ok ? 'info' : 'error')
    return
  }
  if (!IN_APP) return
  if (ON_IOS) {
    // iOS lets an app open only its own page in Settings; Wi-Fi is one tap back from there.
    await invoke(`plugin:${IOS_PLUGIN}|open_settings`).catch((error) => addAppLog('wifi', `couldn't open Settings: ${String(error)}`, 'error'))
    addAppLog('wifi', 'opened Settings (iOS only lets apps open their own page: go back to Settings → Wi-Fi)')
    return
  }
  try {
    await invoke('open_wifi_settings')
    addAppLog('wifi', 'opened System Settings → Wi-Fi')
  } catch (error) {
    addAppLog('wifi', `couldn't open Wi-Fi settings: ${String(error)}`, 'error')
  }
}
