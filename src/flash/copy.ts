import { HubError } from '../link/hub.ts'
import { TooBigError } from './deviceAsset.ts'

export const FLASH_COPY = {
  sendWifi: 'Send over Wi-Fi',
  helperWifi: 'Sends go straight to your screen over Wi-Fi.',
  connectFirst: 'Join your screen’s Wi-Fi and tap Connect above to send to it.',
  ownWifi: 'Its own Wi-Fi (for the card in the box):',
  ownWifiPassword: 'password',
  dismiss: 'Dismiss',
  nothing: 'Upload a picture or pick a saved one first.',
  nothingScreen: 'Pick a screen first.',
  preparing: 'Getting your picture ready…',
  sendingWifi: 'Sending over Wi-Fi…',
  restarting: 'Restarting your screen…',
  done: 'Done. Your screen is showing it now.',
  serialHeading: "Your screen's log",
  serialHelperWifi: 'Live from your screen over Wi-Fi while it’s connected.',
  serialChecksHeading: 'What the screen reported',
  serialChecksNote:
    "The board can only report what it sent: nothing is wired back from the screen, so it can't see the glass. If these are ticked but the screen stays dark, the problem is the wiring, power or the screen itself.",
  serialEmpty: 'Nothing received yet. Connect to your screen to see its log.',
  serialListening: 'Listening to your screen…',
  sendTo: 'Send to',
  sendToThis: 'This screen',
  sendToOff: 'not answering last time',
  sendLinked: (name: string) => `Send to ${name}`,
  linkedHelper: 'Goes straight to each one over your shared Wi-Fi network.',
  linkedSelfHelper: 'Goes straight to each one over your shared Wi-Fi network, this screen too.',
  doneBoth: 'Done. This screen and the others are showing it now.',
  sendingLinked: (name: string) => `Sending to ${name}…`,
  doneLinked: 'Done. Each screen got it over your Wi-Fi network.',
} as const

export type FlashProblem =
  | 'too-big'
  | 'failed'
  | 'hub-old'
  | 'hub-radio-off'
  | 'hub-silent'
  | 'linked-off'
  | 'linked-flash'
  | 'no-network'

const MESSAGES: Record<FlashProblem, string> = {
  'too-big': 'This is too big for your screen, even with strong compression.',
  failed: "The picture didn't reach your screen. Try again.",
  'hub-old':
    'Your screen has firmware from before linking. Update it first on the Update page, then try again.',
  'hub-radio-off': "Your screen's radio didn't start. Switch it off and on again, then try again.",
  'hub-silent': 'Your screen stopped answering. Check you’re still on its Wi-Fi, then try again.',
  'linked-off': "That board didn't answer. Check it's switched on and near your screen, then try again.",
  'linked-flash': "The other board couldn't save it. Try again; if it keeps happening, update that board on the Update page.",
  'no-network':
    'Your other screens are on your shared Wi-Fi network. Put your phone on that network, then connect to one of them on the Boards page.',
}

export function problemMessage(problem: FlashProblem, detail?: string): string {
  if (problem === 'failed' && detail) return detail
  return MESSAGES[problem]
}

const HUB_PROBLEMS: Record<HubError['problem'], FlashProblem> = {
  'old-firmware': 'hub-old',
  'radio-off': 'hub-radio-off',
  'no-answer': 'hub-silent',
  off: 'linked-off',
  failed: 'linked-flash',
}

/** Turns anything thrown during a send into a plain problem. */
export function problemFor(error: unknown): { problem: FlashProblem; detail?: string } {
  if (error instanceof TooBigError) return { problem: 'too-big' }
  if (error instanceof HubError) return { problem: HUB_PROBLEMS[error.problem] }
  return { problem: 'failed', detail: error instanceof Error ? error.message : undefined }
}
