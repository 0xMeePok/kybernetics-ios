// @vitest-environment happy-dom
import { IDBFactory } from 'fake-indexeddb'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import { BOARD_STORAGE_KEY } from './boards.ts'
import { FLASH_COPY } from './flash/copy.ts'
import { parseClock } from './clock/clockCore.ts'
import { resetExampleTurn } from './exampleTurn.ts'
import { CLOCK_TYPE, readMediaHeader } from './flash/mediaImage.ts'
import { setFlashDriver } from './flash/useFlash.ts'
import { fakeScreenWifi } from './flash/fakeScreenWifi.ts'
import { currentScreenWifi, ScreenWifiError, setScreenWifi, WIFI_MESSAGES } from './flash/screenWifi.ts'
import { pageLoaded } from './pageLoaded.ts'

/*
 * The website's send tests (flash.test.tsx there), for the app: everything goes over the screen's
 * own Wi-Fi. The website's USB cases (installing, the board picker, the device list) have no
 * counterpart here; the app's own (no USB at all, connecting by address) take their place.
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

let root: Root | null = null
let calls: Record<string, unknown[][]>

/** The last picture the fake screen took, read back from its header. */
let lastSent: { crc32: number; length: number } | null = null

/** Records what is made for the screen, and hands back a small JPEG. */
function fakeDriver() {
  setFlashDriver({
    prepareDeviceAsset: async (source, screen, budget) => {
      calls.prepare = [...(calls.prepare ?? []), [source, screen, budget]]
      return { kind: 'jpeg', bytes: JPEG, strength: 'light' }
    },
  })
}

beforeEach(() => {
  document.body.innerHTML = ''
  globalThis.indexedDB = new IDBFactory()
  localStorage.clear()
  resetExampleTurn()
  localStorage.setItem(BOARD_STORAGE_KEY, 'devkit-30')
  calls = {}
  lastSent = null
  fakeDriver()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.stubGlobal('Image', FakeImage)
})

afterEach(() => {
  if (root) {
    act(() => root?.unmount())
    root = null
  }
  setScreenWifi(null)
  setFlashDriver()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  window.history.replaceState(null, '', '/pictures')
})

async function settle(ms = 40) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

/** Mounts the site on a page: Pictures by default, or the Screens page for the examples. */
async function mount(path: '/pictures' | '/screens' = '/pictures') {
  window.history.replaceState(null, '', path)
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root?.render(<App />))
  await pageLoaded()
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

function button(label: string) {
  return [...document.querySelectorAll('button')].find((element) => element.textContent === label)
}

const wifiButton = () => button(FLASH_COPY.sendWifi)

function flashText() {
  return document.querySelector('section.flash')?.textContent ?? ''
}



/**
 * Connects the page to a fake screen over its own Wi-Fi, as a phone that joined it would.
 * `boardOutput`: what the screen logs once it has taken a picture, as a real one would.
 */
async function connectOverWifi(boardOutput?: (sent: { crc32: number; length: number } | null) => string) {
  let fake: ReturnType<typeof fakeScreenWifi> | undefined
  await act(async () => {
    fake = fakeScreenWifi()
  })
  const screen = fake!.screen as unknown as { sendMedia: (image: Uint8Array, onProgress: (fraction: number) => void) => Promise<void> }
  const send = screen.sendMedia
  screen.sendMedia = async (image, onProgress) => {
    await send(image, onProgress)
    const header = readMediaHeader(image)
    lastSent = header && { crc32: header.crc32, length: header.length }
    if (boardOutput) for (const line of boardOutput(lastSent).split(/\r?\n/).filter(Boolean)) fake!.say(line)
  }
  return fake!
}

describe('put it on my screen (ASH-19)', () => {
  it('waits for something to send', async () => {
    await mount()
    await connectOverWifi()
    expect(wifiButton()?.getAttribute('aria-disabled')).toBe('true')
    expect(flashText()).toContain(FLASH_COPY.nothing)
    await click(wifiButton())
    expect(calls.prepare).toBeUndefined()
  })

  it('sends the clock for the screen to draw, then tells it the time when it asks', async () => {
    const container = await mount('/screens')
    const fake = await connectOverWifi(() => ['I (480) media: Clock, 16 bytes, CRC 0x01020304 OK', 'I (520) clock: needs the time: connect over USB'].join('\r\n'))
    const clock = [...container.querySelectorAll('[role="radio"]')].find((row) => row.textContent?.includes('Digital clock'))
    await click(clock)
    await settle()
    expect(wifiButton()?.getAttribute('aria-disabled')).toBeNull()
    await click(wifiButton())
    await settle(60)
    // Sent as it is (the screen draws the clock), with this phone's time zone.
    const [source] = calls.prepare![0]! as [{ kind: string; type: string; blob: Blob }]
    expect(source).toMatchObject({ kind: 'ready', type: CLOCK_TYPE })
    expect(parseClock(new Uint8Array(await source.blob.arrayBuffer()))?.offsetMin).toBe(-new Date().getTimezoneOffset())
    // The screen asked for the time: it gets this phone's, once, over Wi-Fi.
    expect(fake.lines).toHaveLength(1)
    expect(fake.lines[0]).toMatch(new RegExp(`^time \\d{13} ${-new Date().getTimezoneOffset()}$`))
  })

  it('lays the clock on its side when the screen stands that way, and says so when it sends it', async () => {
    const container = await mount('/screens')
    await connectOverWifi()
    const clock = [...container.querySelectorAll('[role="radio"]')].find((row) => row.textContent?.includes('Digital clock'))
    await click(clock)
    const canvas = () => container.querySelector<HTMLCanvasElement>('.example-canvas')!
    expect([canvas().width, canvas().height]).toEqual([170, 320])
    await click(container.querySelector('input[type="radio"][value="270"]'))
    // The preview turns to read as the screen will: wider than tall.
    expect([canvas().width, canvas().height]).toEqual([320, 170])
    expect(container.querySelector('.board-caption')?.textContent).toBe('Your screen on its side (320 × 170)')
    expect(localStorage.getItem('kybernetics:example-turn')).toBe('3')
    await click(wifiButton())
    await settle(60)
    const [source] = calls.prepare![0]! as [{ blob: Blob }]
    expect(parseClock(new Uint8Array(await source.blob.arrayBuffer()))?.turn).toBe(3)
    expect(clock?.textContent).toContain('On the screen')
    // Upright again: the sideways clock that was sent isn't what would go now.
    await click(container.querySelector('input[type="radio"][value="0"]'))
    expect(clock?.textContent).not.toContain('On the screen')
  })

  it('has no USB at all: no USB button, board picker or device list, just joining the screen’s Wi-Fi', async () => {
    const container = await mount()
    await upload(container)
    expect(wifiButton()?.getAttribute('aria-disabled')).toBe('true')
    expect(flashText()).toContain(FLASH_COPY.connectFirst)
    expect(document.querySelector('.screen-wifi')?.textContent).toContain('ESPER-')
    expect(container.textContent).not.toMatch(/over USB|USB cable/)
    expect(container.querySelector('.flash__usb')).toBeNull()
    expect(container.querySelector('input[name="esper-board"]')).toBeNull()
    // The screen's log shows only once a screen is connected.
    expect(container.querySelector('.serial__log')).toBeNull()
  })

  it('sends over the screen’s own Wi-Fi once connected', async () => {
    const container = await mount()
    await upload(container)
    const fake = await connectOverWifi()
    expect(document.querySelector('.screen-wifi')?.textContent).toContain('Connected to ESPER-AABBCC')
    expect(flashText()).toContain(FLASH_COPY.helperWifi)
    await click(wifiButton())
    await settle(60)
    expect(fake.media).toHaveLength(1)
    expect(readMediaHeader(fake.media[0]!)).toMatchObject({ kind: 'jpeg', length: JPEG.length })
    // The upload fits, so it is made for the screen with its crop (none here).
    const [source, screen] = calls.prepare![0]!
    expect(source).toMatchObject({ kind: 'convert', animated: false, crop: null })
    expect(screen).toMatchObject({ width: 170, height: 320 })
    expect(flashText()).toContain(FLASH_COPY.done)

    // The ✕ clears it.
    await click(document.querySelector(`.flash__status button[aria-label="${FLASH_COPY.dismiss}"]`))
    expect(flashText()).not.toContain(FLASH_COPY.done)
  })

  it('clears "Done" when another item is picked', async () => {
    const container = await mount('/screens')
    await connectOverWifi()
    const row = (title: string) => [...container.querySelectorAll('[role="radio"]')].find((node) => node.textContent?.includes(title))
    await click(row('Digital clock'))
    await settle()
    await click(wifiButton())
    await settle()
    expect(flashText()).toContain(FLASH_COPY.done)

    await click(row('Callout'))
    await settle()
    expect(flashText()).not.toContain(FLASH_COPY.done)
  })

  it('says plainly when the screen didn’t answer', async () => {
    const container = await mount()
    await upload(container)
    const fake = await connectOverWifi()
    ;(fake.screen as unknown as { sendMedia: () => Promise<void> }).sendMedia = async () => {
      throw new ScreenWifiError('unreachable')
    }
    await click(wifiButton())
    await settle()
    expect(document.querySelector('.flash [role="alert"]')?.textContent).toBe(WIFI_MESSAGES.unreachable)
  })

  it('connects to a screen on another network by its address', async () => {
    const asked: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        asked.push(url)
        const info = { firmware: 'ESPER player', version: '1.29.0', board: 'c3-mini', own: 'ESPER-C0FFEE', network: 'none', capacity: 1 }
        return new Response(JSON.stringify(info), { status: 200 })
      }),
    )
    const container = await mount()
    await click(container.querySelector('.screen-wifi__address summary'))
    const input = container.querySelector<HTMLInputElement>('.screen-wifi__address input')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, '192.168.0.42')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await new Promise((resolve) => setTimeout(resolve, 40))
    })
    await settle()
    expect(asked[0]).toBe('http://192.168.0.42/info')
    expect(currentScreenWifi()?.info.own).toBe('ESPER-C0FFEE')
    expect(document.querySelector('.screen-wifi')?.textContent).toContain('Connected to ESPER-C0FFEE at 192.168.0.42')
    // The screen's log is read once connected.
    expect(asked.some((url) => url.startsWith('http://192.168.0.42/log?since='))).toBe(true)
  })

  it('refuses a screen whose firmware is too old for Wi-Fi', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ firmware: 'ESPER player', version: '1.23.0', board: 'devkit-30' }), { status: 200 })),
    )
    const container = await mount()
    await click(container.querySelector('.screen-wifi__address summary'))
    const input = container.querySelector<HTMLInputElement>('.screen-wifi__address input')!
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setter.call(input, '192.168.0.42')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      input.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      await new Promise((resolve) => setTimeout(resolve, 40))
    })
    await settle()
    expect(currentScreenWifi()).toBeNull()
    expect(document.querySelector('.screen-wifi [role="alert"]')?.textContent).toBe(WIFI_MESSAGES['old-firmware'])
  })

  it("shows the screen's log over Wi-Fi and what it says about the picture", async () => {
    const container = await mount()
    await upload(container)
    await connectOverWifi((sent) =>
      [
        '\x1b[0;32mI (412) esper: ESPER player 1.29.0 on a 170x320 screen\x1b[0m',
        'I (413) esper: board devkit-30: 1.9-inch ST7789 on an ESP32 DevKit 30-pin, BLK GPIO 17, button GPIO 16',
        `I (520) media: JPEG, ${sent!.length} bytes, CRC 0x${sent!.crc32.toString(16).padStart(8, '0')} OK`,
        'I (560) media: drew JPEG 170x320 at (0,0)',
        'I (561) esper: backlight on: showing the picture',
      ].join('\r\n'),
    )
    await click(wifiButton())
    await settle(60)

    const log = document.querySelector('.serial__log')?.textContent ?? ''
    expect(log).toContain('ESPER player 1.29.0 on a 170x320 screen')

    const checks = [...document.querySelectorAll('.serial__check')].map((item) => [item.className, item.textContent])
    expect(checks.every(([className]) => className!.includes('--ok'))).toBe(true)
    expect(checks.map(([, text]) => text).join(' ')).toContain('Picture matches what this app sent')
  })

  it('flags firmware built for another board than the screen says it is', async () => {
    const container = await mount()
    await upload(container)
    await connectOverWifi(() => 'I (413) esper: board devkit-38: 1.9-inch ST7789 on an ESP32 DevKit 38-pin, BLK GPIO 32, button GPIO 33')
    await click(wifiButton())
    await settle(60)
    const bad = document.querySelector('.serial__check--bad')?.textContent
    expect(bad).toContain('Built for devkit-38, not devkit-30')
  })

  it('marks an upload "Selected" until it is sent, then "On the screen" while the screen agrees', async () => {
    let report = (sent: { crc32: number; length: number } | null) =>
      `I (520) media: JPEG, ${sent!.length} bytes, CRC 0x${sent!.crc32.toString(16).padStart(8, '0')} OK`
    const container = await mount()
    await upload(container)
    await connectOverWifi((sent) => report(sent))
    await settle(60)
    const tile = () => container.querySelector('.upload-tile')?.getAttribute('aria-label')
    expect(tile()).toBe('cat.png, picture, Selected')
    expect(container.querySelector('.upload-scrim--selected')?.textContent).toBe('Selected')

    await click(wifiButton())
    await settle(60)
    expect(tile()).toBe('cat.png, picture, On the screen')
    expect(container.querySelector('.upload-scrim--selected')).toBeNull()

    // The screen now reports a picture this app didn't send: nothing is marked.
    report = () => 'I (520) media: JPEG, 99 bytes, CRC 0xdeadbeef OK'
    await click(wifiButton())
    await settle(60)
    expect(tile()).toBe('cat.png, picture, Selected')
    expect(container.textContent).not.toContain('On the screen')
  })
})
