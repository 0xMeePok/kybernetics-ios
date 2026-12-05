import { DEVICE_STORAGE_KEY } from './flash/deviceStore.ts'
import { reloadScreens } from './flash/screens.ts'
import { nativeDriver, type FlashDriver } from './flash/useFlash.ts'
import { checkPlayer, type ScreenInfo } from './flash/wifi.ts'

export const TEST_SCREEN_URL = 'http://192.168.0.16/'

const info = (version: string): ScreenInfo => ({
  firmware: 'ESPER player',
  version,
  hostname: 'esper-49f5c0',
  screen: { width: 170, height: 320 },
  capacity: 2293760,
})

/**
 * A screen on the Wi-Fi, for tests: it keeps what it's sent (checking its player is new enough,
 * as the real route does) and can print lines into its log for the page to read over Wi-Fi.
 */
export function fakeWifiScreen(version = '1.23.0') {
  let log = ''
  const sent: Uint8Array[] = []
  const driver: FlashDriver = {
    ...nativeDriver,
    findScreen: async (url) => ({ url, localUrl: 'http://esper-49f5c0.local/', info: info(version) }),
    readLog: async (_device, since) => {
      const start = since > log.length ? 0 : since
      return { text: log.slice(start), start, next: log.length }
    },
    sendToScreen: async (device, image, _screen, onProgress) => {
      checkPlayer(image, version)
      sent.push(image)
      onProgress?.(1)
      return { base: device.url, info: info(version) }
    },
  }
  return {
    driver,
    sent,
    last: (): Uint8Array | null => sent.at(-1) ?? null,
    says: (text: string) => {
      log += text
    },
  }
}

/** The app already knows the test screen, as after connecting to it. */
export function knowTestScreen() {
  localStorage.setItem(DEVICE_STORAGE_KEY, JSON.stringify({ url: TEST_SCREEN_URL, localUrl: null, savedAt: 1 }))
  reloadScreens()
}
