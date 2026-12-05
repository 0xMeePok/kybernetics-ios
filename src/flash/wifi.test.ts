import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearAppLog, formatAppLog } from '../native/appLog.ts'
import { problemWords, scanNetworks, sendWifiDetails, setupBase, setupStatus } from './setup.ts'
import { packMediaImage } from './mediaImage.ts'
import { checkPlayer, findScreen, olderVersion, readLog, screenAddress, sendToScreen, WifiError } from './wifi.ts'

// Outside the app (as here) requests go through fetch, so these stub fetch. In the app the same
// calls go through Rust (src-tauri/src/http.rs).
const DEVICE = { url: 'http://192.168.0.16/', localUrl: 'http://esper-49f5c0.local/', savedAt: 1 }
const SCREEN = { width: 170, height: 320 }
const IMAGE = new Uint8Array([1, 2, 3])

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

afterEach(() => {
  vi.unstubAllGlobals()
  clearAppLog()
})

describe('sendToScreen', () => {
  it('asks the screen for its details, then posts the picture, and logs both requests', async () => {
    const fetch = vi.fn(async (url: string) =>
      url.endsWith('info') ? json({ screen: SCREEN, capacity: 2293760 }) : json({ ok: true, message: 'Saved' }),
    )
    vi.stubGlobal('fetch', fetch)
    await expect(sendToScreen(DEVICE, IMAGE, SCREEN)).resolves.toMatchObject({ base: 'http://192.168.0.16/' })
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['http://192.168.0.16/info', 'http://192.168.0.16/media'])
    const post = fetch.mock.calls[1] as unknown as [string, RequestInit]
    expect(post[1].method).toBe('POST')
    expect(new Uint8Array(post[1].body as ArrayBuffer)).toEqual(IMAGE)
    // Nothing like the website's Local Network Access flag: the app isn't a web page.
    expect((post[1] as { targetAddressSpace?: string }).targetAddressSpace).toBeUndefined()
    const log = formatAppLog()
    expect(log).toMatch(/GET http:\/\/192\.168\.0\.16\/info → 200 .* ms/)
    expect(log).toMatch(/POST http:\/\/192\.168\.0\.16\/media → 200 .*sent 3 B/)
  })

  it('tries the .local name when the address has changed', async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url.startsWith('http://192.168.0.16/')) throw new TypeError('Failed to fetch')
      return url.endsWith('info') ? json({ screen: SCREEN }) : json({ ok: true })
    })
    vi.stubGlobal('fetch', fetch)
    await sendToScreen(DEVICE, IMAGE, SCREEN)
    expect(fetch.mock.calls.at(-1)![0]).toBe('http://esper-49f5c0.local/media')
    expect(formatAppLog()).toMatch(/GET http:\/\/192\.168\.0\.16\/info ✗/)
  })

  it('reports unreachable when no address answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    await expect(sendToScreen(DEVICE, IMAGE, SCREEN)).rejects.toMatchObject({ problem: 'unreachable' })
  })

  it("refuses another screen, and passes on the screen's own message", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ screen: { width: 240, height: 320 } })))
    await expect(sendToScreen(DEVICE, IMAGE, SCREEN)).rejects.toMatchObject({ problem: 'other-screen' })

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.endsWith('info') ? json({ screen: SCREEN }) : json({ ok: false, message: 'The picture arrived damaged. Try again.' }, 400),
      ),
    )
    const error = await sendToScreen(DEVICE, IMAGE, SCREEN).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(WifiError)
    expect((error as WifiError).message).toBe('The picture arrived damaged. Try again.')
  })
})

describe('screenAddress', () => {
  it("takes the screen's Wi-Fi name, its .local name, an IP address or an http address", () => {
    expect(screenAddress('ESPER-49F5C0')).toBe('http://esper-49f5c0.local/')
    expect(screenAddress(' esper-49f5c0.local ')).toBe('http://esper-49f5c0.local/')
    expect(screenAddress('192.168.0.16')).toBe('http://192.168.0.16/')
    expect(screenAddress('http://192.168.0.16/info')).toBe('http://192.168.0.16/')
    expect(screenAddress('192.168.0.16:8080')).toBe('http://192.168.0.16:8080/')
    expect(screenAddress('10.0.2.2:8080')).toBe('http://10.0.2.2:8080/')
  })

  it('takes the ?screen= link from the setup page', () => {
    const link = `https://esper-magician.vercel.app/?screen=${encodeURIComponent('http://192.168.0.16/')}`
    expect(screenAddress(link)).toBe('http://192.168.0.16/')
    expect(screenAddress('?screen=http://192.168.0.16/')).toBe('http://192.168.0.16/')
    expect(screenAddress(`https://esper-magician.vercel.app/?screen=${encodeURIComponent('https://evil.example/')}`)).toBeNull()
  })

  it('refuses anything that is not plain http', () => {
    expect(screenAddress('')).toBeNull()
    expect(screenAddress('https://192.168.0.16/')).toBeNull()
    expect(screenAddress('javascript:alert(1)')).toBeNull()
    expect(screenAddress('not a host')).toBeNull()
  })
})

describe('findScreen', () => {
  it('checks the screen is there and learns its .local name, keeping a port', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ screen: SCREEN, hostname: 'esper-49f5c0' })))
    await expect(findScreen('http://192.168.0.16/', SCREEN)).resolves.toMatchObject({
      url: 'http://192.168.0.16/',
      localUrl: 'http://esper-49f5c0.local/',
    })
    await expect(findScreen('http://127.0.0.1:8080/', SCREEN)).resolves.toMatchObject({ localUrl: 'http://esper-49f5c0.local:8080/' })
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))
    await expect(findScreen('http://192.168.0.16/', SCREEN)).rejects.toMatchObject({ problem: 'unreachable' })
  })

  it("says so when something answers that isn't a screen", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>printer</html>')))
    await expect(findScreen('http://192.168.0.20/', SCREEN)).rejects.toThrow(/not like an ESPER screen/)
  })
})

describe('readLog', () => {
  it('reads new log text and where to carry on from', async () => {
    const fetch = vi.fn(
      async (_url: string) => new Response('I (1) setup: hotspot off\r\n', { headers: { 'X-Log-Start': '120', 'X-Log-Next': '146' } }),
    )
    vi.stubGlobal('fetch', fetch)
    await expect(readLog(DEVICE, 100)).resolves.toEqual({ text: 'I (1) setup: hotspot off\r\n', start: 120, next: 146 })
    expect(fetch.mock.calls[0]![0]).toBe('http://192.168.0.16/log?since=100')
  })

  it('treats a screen without /log (older firmware) as unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not found', { status: 404 })))
    await expect(readLog(DEVICE, 0)).rejects.toMatchObject({ problem: 'unreachable' })
  })
})

describe('Wi-Fi setup from the hotspot', () => {
  it('reads the address to use, defaulting to http', () => {
    expect(setupBase('192.168.4.1')).toBe('http://192.168.4.1/')
    expect(setupBase(' 10.0.2.2:8080 ')).toBe('http://10.0.2.2:8080/')
    expect(setupBase('https://192.168.4.1')).toBeNull()
    expect(setupBase('')).toBeNull()
  })

  it('scans, sends the details form-encoded, and reads the status', async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('scan')) return json([{ ssid: 'Home & Co', rssi: -50, locked: true }])
      if (url.endsWith('wifi')) return json({ ok: true, message: 'Joining' }, init?.method === 'POST' ? 202 : 404)
      return json({ setup: true, hotspot: 'ESPER-49F5C0', state: 'joining', ssid: 'Home & Co', problem: '', url: '', local: 'http://esper-49f5c0.local/' })
    })
    vi.stubGlobal('fetch', fetch)
    const base = 'http://192.168.4.1/'
    await expect(scanNetworks(base)).resolves.toEqual([{ ssid: 'Home & Co', rssi: -50, locked: true }])
    await sendWifiDetails(base, 'Home & Co', 'p@ss word')
    const [, init] = fetch.mock.calls[1] as unknown as [string, RequestInit]
    expect(new TextDecoder().decode(new Uint8Array(init.body as ArrayBuffer))).toBe('ssid=Home%20%26%20Co&password=p%40ss%20word')
    expect(init.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' })
    await expect(setupStatus(base)).resolves.toMatchObject({ state: 'joining', hotspot: 'ESPER-49F5C0' })
    // The password itself never goes in the app log.
    expect(formatAppLog()).not.toContain('p@ss')
  })

  it("passes on the screen's reason when it won't take the details", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ok: false, message: 'Check the network name and password.' }, 400)))
    await expect(sendWifiDetails('http://192.168.4.1/', 'x', '')).rejects.toThrow('Check the network name and password.')
  })

  it('says why joining failed in plain words', () => {
    expect(problemWords('wrong password', 'Home')).toMatch(/password for Home was wrong/)
    expect(problemWords('network not found (out of range, or 5 GHz only)', 'Home')).toMatch(/2\.4 GHz/)
    expect(problemWords("the router didn't answer", 'Home')).toMatch(/didn’t answer/)
    expect(problemWords('disconnected', 'Home')).toMatch(/couldn’t join Home \(disconnected\)/)
  })
})

describe('which player each kind needs', () => {
  const image = (kind: Parameters<typeof packMediaImage>[0]) => packMediaImage(kind, new Uint8Array([1, 2, 3]), SCREEN)

  it('compares versions number by number', () => {
    expect(olderVersion('1.4.0', '1.6.0')).toBe(true)
    expect(olderVersion('1.10.0', '1.9.0')).toBe(false)
    expect(olderVersion('1.23.0', '1.23.0')).toBe(false)
  })

  it('lets pictures go to any player, and stops newer kinds at an older one before sending', () => {
    expect(() => checkPlayer(image('jpeg'), '1.4.0')).not.toThrow()
    expect(() => checkPlayer(image('gif'), '1.4.0')).not.toThrow()
    expect(() => checkPlayer(image('scene'), '1.5.0')).toThrow(/too old for text designs: it needs 1\.6\.0/)
    expect(() => checkPlayer(image('shots'), '1.6.1')).toThrow(/needs 1\.7\.0/)
    expect(() => checkPlayer(image('guess'), '1.12.0')).toThrow(/Forehead: it needs 1\.13\.0/)
    expect(() => checkPlayer(image('bottle'), '1.16.0')).toThrow(/Spin the Bottle: it needs 1\.17\.0/)
    expect(() => checkPlayer(image('bottle'), '1.23.0')).not.toThrow()
  })

  it('checks the player before posting anything', async () => {
    const fetch = vi.fn(async (url: string) => (url.endsWith('info') ? json({ screen: SCREEN, version: '1.4.0' }) : json({ ok: true })))
    vi.stubGlobal('fetch', fetch)
    await expect(sendToScreen(DEVICE, image('shots'), SCREEN)).rejects.toThrow(/too old for the shot counter/)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['http://192.168.0.16/info'])
  })
})
