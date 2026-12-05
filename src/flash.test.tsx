// @vitest-environment happy-dom
import { IDBFactory } from 'fake-indexeddb'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import { FLASH_COPY } from './flash/copy.ts'
import { DEVICE_STORAGE_KEY, readKnownDevice } from './flash/deviceStore.ts'
import { readMediaHeader } from './flash/mediaImage.ts'
import { reloadScreens, rememberScreen, SEND_TO_STORAGE_KEY, SCREENS_STORAGE_KEY } from './flash/screens.ts'
import { setSetupDriver, type SetupDriver, type SetupStatus } from './flash/setup.ts'
import { nativeDriver, setFlashDriver, type FlashDriver } from './flash/useFlash.ts'
import { WifiError } from './flash/wifi.ts'
import { clearAppLog, formatAppLog } from './native/appLog.ts'

/**
 * The app's flows, Wi-Fi only: sending from a page (to one screen or several), finding the
 * screen (link → screen), its log (link → logs) and setting up its Wi-Fi (link → setup).
 */
class FakeImage {
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  naturalWidth = 400
  naturalHeight = 600
  #src = ''
  set src(value: string) {
    this.#src = value
    queueMicrotask(() => this.onload?.())
  }
  get src() {
    return this.#src
  }
}

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9])
const URLS = ['http://192.168.1.23/', 'http://esper-a1b2c3.local/']
const INFO = { firmware: 'ESPER player', version: '1.23.0', hostname: 'esper-a1b2c3', screen: { width: 170, height: 320 }, capacity: 2293760 }

let root: Root | null = null
let calls: Record<string, unknown[][]>

type Fakes = {
  sendToScreen?: FlashDriver['sendToScreen']
  findScreen?: FlashDriver['findScreen']
  readLog?: FlashDriver['readLog']
}

function record(name: string, ...args: unknown[]) {
  calls[name] = [...(calls[name] ?? []), args]
}

function fakeDriver(fakes: Fakes = {}): FlashDriver {
  return {
    ...nativeDriver,
    prepareDeviceAsset: async (source, screen, budget) => {
      record('prepare', source, screen, budget)
      return { kind: 'jpeg', bytes: JPEG, strength: 'light' }
    },
    readLog:
      fakes.readLog ??
      (async (_device, since) => {
        record('readLog', since)
        return { text: '', start: since, next: since }
      }),
    findScreen:
      fakes.findScreen ??
      (async (url) => {
        record('findScreen', url)
        return { url, localUrl: 'http://esper-49f5c0.local/', info: { ...INFO, hostname: 'esper-49f5c0' } }
      }),
    sendToScreen:
      fakes.sendToScreen ??
      (async (device, image, screen, onProgress) => {
        record('sendToScreen', device, image, screen)
        onProgress?.(0.5)
        return { base: device.url, info: INFO }
      }),
  }
}

beforeEach(() => {
  document.body.innerHTML = ''
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  reloadScreens()
  clearAppLog()
  calls = {}
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal('Image', FakeImage)
})

afterEach(() => {
  if (root) {
    act(() => root?.unmount())
    root = null
  }
  window.history.replaceState(null, '', '/pictures')
  setFlashDriver()
  setSetupDriver()
  vi.unstubAllGlobals()
})

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

async function mount(path = '/pictures') {
  window.history.replaceState(null, '', path)
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(<App />))
  await settle()
  return container
}

async function upload(container: HTMLElement) {
  const input = container.querySelector('input[type="file"]') as HTMLInputElement
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [new File([new Uint8Array(500)], 'cat.png', { type: 'image/png' })],
  })
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 60))
  })
  await settle(60)
}

async function click(element: Element | null | undefined) {
  if (!element) throw new Error('missing element')
  await act(async () => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 40))
  })
}

async function type(input: Element | null, value: string) {
  if (!(input instanceof HTMLInputElement)) throw new Error('missing input')
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function submit(form: Element | null) {
  if (!form) throw new Error('missing form')
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
  await settle()
}

function button(label: string | RegExp) {
  return [...document.querySelectorAll('button')].find((element) =>
    typeof label === 'string' ? element.textContent === label : label.test(element.textContent ?? ''),
  )
}

const wifiButton = () => button(FLASH_COPY.sendWifi) ?? button(/^Send to \d+ screens$/)
const flashText = () => document.querySelector('section.flash[aria-label="Put it on your screen"]')?.textContent ?? ''
const knowScreen = (localUrl: string | null = null) => {
  localStorage.setItem(DEVICE_STORAGE_KEY, JSON.stringify({ url: URLS[0], localUrl, savedAt: 1 }))
  reloadScreens()
}
const crcLine = (sent: { crc32: number; length: number }) =>
  `I (12021) media: JPEG, ${sent.length} bytes, CRC 0x${sent.crc32.toString(16).padStart(8, '0')} OK`

describe('putting it on the screen, over Wi-Fi only', () => {
  it('has no USB anywhere: no USB button, board picker or serial port', async () => {
    setFlashDriver(fakeDriver())
    const container = await mount()
    await upload(container)
    expect([...document.querySelectorAll('button')].some((element) => /USB/.test(element.textContent ?? ''))).toBe(false)
    expect(container.querySelector('input[name="esper-board"]')).toBeNull()
    expect(container.textContent).not.toMatch(/esptool|Improv|serial port/i)
  })

  it('waits for something to send and a screen to send to, and points to link → screen', async () => {
    setFlashDriver(fakeDriver())
    const container = await mount()
    expect(wifiButton()?.getAttribute('aria-disabled')).toBe('true')
    expect(flashText()).toContain(FLASH_COPY.nothing)
    await upload(container)
    expect(wifiButton()?.getAttribute('aria-disabled')).toBe('true')
    expect(flashText()).toContain(FLASH_COPY.connectFirst)
    await click(button(FLASH_COPY.findScreen))
    expect(window.location.pathname).toBe('/screen')
  })

  it('sends over Wi-Fi, then marks the upload "On the screen" once the screen takes it', async () => {
    knowScreen(URLS[1])
    setFlashDriver(fakeDriver())
    const container = await mount()
    await upload(container)
    const tile = () => container.querySelector('.upload-tile')?.getAttribute('aria-label')
    expect(tile()).toBe('cat.png, picture, Selected')
    expect(flashText()).toContain(`${FLASH_COPY.sendingTo} ${URLS[0]}`)

    await click(wifiButton())
    await settle()
    const [device, image] = calls.sendToScreen![0]! as [unknown, Uint8Array]
    expect(device).toMatchObject({ url: URLS[0], localUrl: URLS[1] })
    expect(readMediaHeader(image)).toMatchObject({ kind: 'jpeg', screen: { width: 170, height: 320 }, length: JPEG.length })
    // The page's brightness goes in the header (byte 0x18).
    expect(image[0x18]).toBe(100)
    expect(flashText()).toContain(FLASH_COPY.done)
    expect(flashText()).toContain(FLASH_COPY.doneSentWifi)
    expect(tile()).toBe('cat.png, picture, On the screen')
    expect(formatAppLog()).toMatch(/made jpeg for the screen: 9 bytes .*brightness 100%, CRC 0x/)

    await click(document.querySelector(`.flash__status button[aria-label="${FLASH_COPY.dismiss}"]`))
    expect(flashText()).not.toContain(FLASH_COPY.done)
  })

  it('leaves the badge alone and says why when the screen turns it down', async () => {
    knowScreen()
    setFlashDriver(
      fakeDriver({
        sendToScreen: async () => {
          throw new WifiError('failed', 'The picture arrived damaged. Try again.')
        },
      }),
    )
    const container = await mount()
    await upload(container)
    await click(wifiButton())
    await settle()
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('The picture arrived damaged. Try again.')
    expect(container.querySelector('.upload-tile')?.getAttribute('aria-label')).toBe('cat.png, picture, Selected')
    expect(formatAppLog()).toMatch(/sending to 192\.168\.1\.23 failed: The picture arrived damaged/)
  })

  it('sends to several screens on the Wi-Fi at once, the one whose log is read first', async () => {
    knowScreen()
    rememberScreen({ url: 'http://192.168.1.40/', localUrl: null, savedAt: 2 }, 'esper-c0ffee')
    rememberScreen({ url: URLS[0]!, localUrl: null, savedAt: 3 }, 'esper-a1b2c3')
    setFlashDriver(fakeDriver())
    const container = await mount()
    await upload(container)
    const ticks = [...container.querySelectorAll<HTMLInputElement>('input[name="send-to"]')]
    expect(ticks.map((tick) => [tick.value, tick.checked])).toEqual([
      [URLS[0], true],
      ['http://192.168.1.40/', true],
    ])
    expect(button('Send to 2 screens')).toBeTruthy()
    await click(button('Send to 2 screens'))
    await settle()
    expect(calls.sendToScreen!.map(([device]) => (device as { url: string }).url)).toEqual([URLS[0], 'http://192.168.1.40/'])
    expect(flashText()).toContain('Done. esper-a1b2c3, esper-c0ffee are showing it now.')

    // Untick one: back to a single screen.
    await click(container.querySelector('input[name="send-to"][value="http://192.168.1.40/"]'))
    expect(button(FLASH_COPY.sendWifi)).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(SEND_TO_STORAGE_KEY)!)).toEqual([URLS[0]])
  })
})

describe('link → screen', () => {
  it('connects to a screen by its Wi-Fi name, checking GET /info first, and remembers it', async () => {
    setFlashDriver(fakeDriver())
    const container = await mount('/screen')
    expect(container.querySelector('h1')?.textContent).toBe('Screen')
    await type(container.querySelector('.flash__connect input'), ' ESPER-49F5C0 ')
    await submit(container.querySelector('.flash__connect'))
    expect(calls.findScreen).toEqual([['http://esper-49f5c0.local/']])
    expect(readKnownDevice()).toMatchObject({ url: 'http://esper-49f5c0.local/' })
    expect(container.querySelector('.info-table')?.textContent).toContain('ESPER player 1.23.0')
    expect(JSON.parse(localStorage.getItem(SCREENS_STORAGE_KEY)!)).toMatchObject([{ url: 'http://esper-49f5c0.local/', name: 'esper-49f5c0' }])
    expect(container.textContent).toContain('Screens you’ve used'.replace('’', "'"))

    await click(button(FLASH_COPY.change))
    expect(readKnownDevice()).toBeNull()
    expect(container.querySelector('.flash__connect')).toBeTruthy()
  })

  it("explains when it can't find the screen", async () => {
    setFlashDriver(
      fakeDriver({
        findScreen: async () => {
          throw new WifiError('unreachable', 'connection refused: nothing is listening at that address and port')
        },
      }),
    )
    const container = await mount('/screen')
    const connect = async (value: string) => {
      await type(container.querySelector('.flash__connect input'), value)
      await submit(container.querySelector('.flash__connect'))
    }
    await connect('https://example.com/')
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(FLASH_COPY.connectBad)
    await connect('192.168.0.16')
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(FLASH_COPY.connectUnreachable)
    expect(container.querySelector('.flash__connect')?.textContent).toContain('connection refused')
    expect(readKnownDevice()).toBeNull()
  })
})

describe("the screen's log, read over Wi-Fi", () => {
  it('reads it on the page that sends, and checks what arrived against what was sent', async () => {
    knowScreen()
    let sent: { crc32: number; length: number } | null = null
    let reported = false
    setFlashDriver(
      fakeDriver({
        sendToScreen: async (device, image) => {
          const header = readMediaHeader(image)!
          sent = { crc32: header.crc32, length: header.length }
          return { base: device.url, info: INFO }
        },
        readLog: async (_device, since) => {
          if (since === 0) {
            const text = 'I (688) esper: ESPER player 1.23.0 on a 170x320 screen\r\n'
            return { text, start: 0, next: text.length }
          }
          if (sent && !reported) {
            reported = true
            const text = [crcLine(sent), 'I (12131) media: drew JPEG 170x320 at (0,0)', ''].join('\r\n')
            return { text, start: since, next: since + text.length }
          }
          return { text: '', start: since, next: since }
        },
      }),
    )
    const container = await mount()
    await settle(1100)
    expect(document.querySelector('.serial__log')?.textContent).toContain('ESPER player 1.23.0')

    await upload(container)
    await click(wifiButton())
    await settle(2200)
    expect(document.querySelector('.serial__log')?.textContent).toContain('media: JPEG')
    const checks = [...document.querySelectorAll('.serial__check')].map((item) => item.textContent).join(' ')
    expect(checks).toContain('Picture matches what this app sent')
    expect(checks).toContain('Picture sent to the screen over SPI')
  }, 10000)

  it('shows both logs on link → logs, and keeps trying after misses in a row', async () => {
    knowScreen()
    let reads = 0
    setFlashDriver(
      fakeDriver({
        readLog: async (_device, since) => {
          reads++
          if (reads === 1) return { text: 'I (1) network: on Wi-Fi at http://192.168.0.16/ (also http://esper-49f5c0.local/)\r\n', start: 0, next: 100 }
          if (reads === 2) return { text: 'I (9) setup: hotspot off\r\n', start: since + 500, next: since + 530 }
          if (reads === 3) return { text: 'I (688) esper: ESPER player 1.23.0 on a 170x320 screen\r\n', start: 0, next: 60 }
          throw new WifiError('unreachable', 'no answer within 6 s')
        },
      }),
    )
    const container = await mount('/logs')
    expect(container.querySelector('.app-log')).toBeTruthy()
    await settle(2300)
    const log = () => document.querySelector('.serial__log')?.textContent ?? ''
    expect(log()).toContain('[note] Some lines were missed')
    expect(log()).toContain('[note] The screen started its log again from the beginning')
    await settle(3500)
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(FLASH_COPY.serialWifiFailed)
    expect(log()).toContain('trying every 5 s')
  }, 12000)
})

describe('link → setup, from the screen’s hotspot', () => {
  const STATUS: SetupStatus = {
    setup: true,
    hotspot: 'ESPER-49F5C0',
    state: 'idle',
    ssid: '',
    problem: '',
    url: '',
    local: 'http://esper-49f5c0.local/',
  }

  function fakeSetup(states: Array<Partial<SetupStatus>>): SetupDriver {
    let at = 0
    return {
      setupStatus: async (base) => {
        record('status', base)
        const next = calls.join ? states[Math.min(at++, states.length - 1)]! : {}
        return { ...STATUS, ...next }
      },
      scanNetworks: async (base) => {
        record('scan', base)
        return [
          { ssid: 'HomeWiFi', rssi: -48, locked: true },
          { ssid: 'CoffeeShop', rssi: -63, locked: false },
        ]
      },
      sendWifiDetails: async (base, ssid, password) => {
        record('join', base, ssid, password)
      },
    }
  }

  async function chooseAndJoin(container: HTMLElement, password: string) {
    await click(button('Find networks'))
    await settle()
    expect(calls.scan).toEqual([['http://192.168.4.1/']])
    await click(container.querySelector('input[name="setup-network"][value="HomeWiFi"]'))
    await type(container.querySelector('.setup__form input[type="password"]'), password)
    await submit(container.querySelector('.setup__form'))
  }

  it('finds networks, joins one, and sends to the screen at its new address', async () => {
    setFlashDriver(fakeDriver())
    setSetupDriver(fakeSetup([{ state: 'joining', ssid: 'HomeWiFi' }, { state: 'joined', ssid: 'HomeWiFi', url: 'http://192.168.0.16/' }]))
    const container = await mount('/setup')
    await chooseAndJoin(container, 'esper1234')
    expect(calls.join).toEqual([['http://192.168.4.1/', 'HomeWiFi', 'esper1234']])
    await settle(2300)
    expect(container.querySelector('.setup')?.textContent).toContain('Your screen is on HomeWiFi at http://192.168.0.16/')
    expect(readKnownDevice()).toMatchObject({ url: 'http://192.168.0.16/', localUrl: 'http://esper-49f5c0.local/' })
    expect(formatAppLog()).not.toContain('esper1234')
  }, 8000)

  it('says why joining failed, in plain words', async () => {
    setFlashDriver(fakeDriver())
    setSetupDriver(fakeSetup([{ state: 'failed', ssid: 'HomeWiFi', problem: 'wrong password' }]))
    const container = await mount('/setup')
    await chooseAndJoin(container, 'nope')
    await settle(1200)
    expect(container.querySelector('.setup [role="alert"]')?.textContent).toMatch(/The password for HomeWiFi was wrong/)
    expect(readKnownDevice()).toBeNull()
  }, 8000)

  it('can be pointed at the mock screen instead of 192.168.4.1', async () => {
    setFlashDriver(fakeDriver())
    setSetupDriver(fakeSetup([]))
    const container = await mount('/setup')
    const address = container.querySelector('.setup input') as HTMLInputElement
    expect(address.value).toBe('192.168.4.1')
    await type(address, '10.0.2.2:8081')
    await click(button('Check set-up mode'))
    expect(calls.status).toEqual([['http://10.0.2.2:8081/']])
    expect(container.querySelector('.setup')?.textContent).toContain('ESPER-49F5C0 is in set-up mode.')
  })
})
