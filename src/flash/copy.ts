import { TooBigError } from './deviceAsset.ts'
import { WifiError } from './wifi.ts'

export const FLASH_COPY = {
  sendWifi: 'Send over Wi-Fi',
  sendToMany: (count: number) => `Send to ${count} screens`,
  helperWifi: 'Goes straight to your screen over Wi-Fi.',
  helperMany: 'Goes to each ticked screen over Wi-Fi, one after another.',
  connectFirst: 'Find your screen first, under link → screen.',
  findScreen: 'Find your screen',
  connectHeading: 'Your screen on Wi-Fi',
  connectHelper:
    'Its name or address, like ESPER-49F5C0 (its setup Wi-Fi name), esper-49f5c0.local, 192.168.0.16, or a link with ?screen=. The mock screen on a computer may need its port, like 192.168.0.10:8081.',
  connectLabel: 'Screen name or address',
  connectPlaceholder: 'ESPER-49F5C0',
  connect: 'Connect',
  connecting: 'Asking the screen (GET /info)…',
  connectBad: "That doesn't look like a screen name or address. Try its Wi-Fi name, like ESPER-49F5C0, or an address like 192.168.0.16.",
  connectUnreachable: "Couldn't reach a screen there. Check it's on, runs a player built with Wi-Fi, and is on the same Wi-Fi as this phone.",
  connectOther: "There's a different kind of screen at that address.",
  sendingTo: 'Sends go to',
  change: 'Forget',
  checkAgain: 'Check again',
  dismiss: 'Dismiss',
  sendTo: 'Send to',
  nothing: 'Upload a picture or pick a saved one first.',
  nothingScreen: 'Pick a screen first.',
  preparing: 'Getting it ready…',
  sendingWifi: 'Sending over Wi-Fi…',
  done: 'Done. Your screen is showing it now.',
  doneSentWifi: 'Sent over Wi-Fi; the screen checked its CRC.',
  serialHeading: "Your screen's log",
  serialHelper: 'Read over Wi-Fi every second (GET /log): its last 8 KB first, then each new line.',
  serialChecksHeading: 'What the screen reported',
  serialChecksNote:
    "The ESP32 can only report what it sent: nothing is wired back from the screen, so it can't see the glass. If these are ticked but the screen stays dark, the problem is the wiring, power or the screen itself.",
  serialEmpty: 'Nothing received yet.',
  serialNoScreen: 'Find your screen to read its log.',
  serialWatchWifi: 'Start reading',
  serialReadingWifi: 'Reading the log from',
  serialWifiFailed:
    "The screen isn't answering GET /log. Still trying every 5 seconds. It needs a player built with Wi-Fi, on the same Wi-Fi as this phone.",
  serialStop: 'Stop',
  serialListening: 'Listening to your screen…',
  serialViewLabel: 'Which lines to show',
  serialViewWifi: 'Wi-Fi lines',
  serialViewAll: 'Everything',
  serialNoWifiLines: 'No Wi-Fi lines yet. Pick “Everything” to see the rest.',
  screenWouldShow: 'What your screen would show',
  wifiWaiting: 'Waiting for Wi-Fi messages from your screen…',
  setupMode: 'Set-up mode: your screen has its own Wi-Fi network.',
  setupNoInternet: 'That network has no internet. Use link → setup while you are on it, then switch back to your home Wi-Fi.',
  useThisScreen: 'Send to this screen over Wi-Fi',
  screenInUse: 'Sends go to this screen.',
} as const

export type FlashProblem = 'too-big' | 'unreachable' | 'other-screen' | 'failed'

const MESSAGES: Record<FlashProblem, string> = {
  'too-big': 'This is too big for your screen, even with strong compression.',
  unreachable: "Couldn't reach your screen over Wi-Fi. Check it's switched on and on the same Wi-Fi as this phone.",
  'other-screen': "The screen at that address isn't a 1.9-inch Kybernetics screen.",
  failed: "It didn't reach your screen. Try again.",
}

export function problemMessage(problem: FlashProblem, detail?: string): string {
  if (problem === 'failed' && detail) return detail
  return detail && problem === 'unreachable' ? `${MESSAGES[problem]} (${detail})` : MESSAGES[problem]
}

/** Turns anything thrown during a send into a plain problem. */
export function problemFor(error: unknown): { problem: FlashProblem; detail?: string } {
  if (error instanceof TooBigError) return { problem: 'too-big' }
  if (error instanceof WifiError) {
    if (error.problem === 'failed') return { problem: 'failed', detail: error.message === 'failed' ? undefined : error.message }
    return { problem: error.problem, detail: error.message === error.problem ? undefined : error.message }
  }
  return { problem: 'failed', detail: error instanceof Error ? error.message : undefined }
}
