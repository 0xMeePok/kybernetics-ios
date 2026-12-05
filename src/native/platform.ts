import { androidBridge } from './android.ts'
import { IN_APP } from './tauri.ts'

/**
 * Which phone the app runs on. Android has its own bridge (MainActivity.kt); iOS is told by its
 * web view's user agent (an iPad may say "Macintosh", so touch counts too).
 */
export const ON_ANDROID = androidBridge() !== null

export const ON_IOS =
  IN_APP &&
  !ON_ANDROID &&
  typeof navigator !== 'undefined' &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1))

/** The iOS app's own plugin (src-tauri/plugins/kybernetics in the iOS repo): Swift, for what iOS keeps to itself. */
export const IOS_PLUGIN = 'kybernetics'
