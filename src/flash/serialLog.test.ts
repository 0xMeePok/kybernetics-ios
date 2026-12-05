import { describe, expect, it } from 'vitest'
import { checkBoardLog, isWifiLine, LineBuffer, reportedPicture, screenWifi } from './serialLog.ts'

// From the website's src/flash/serial.test.ts; the USB parts (Improv, MD5, manifests) are gone.
const text = (value: string) => new TextEncoder().encode(value)
const board = (line: string) => ({ source: 'board' as const, text: line })

describe('LineBuffer', () => {
  it('joins chunks into lines and drops colour codes', () => {
    const lines = new LineBuffer()
    expect(lines.push(text('\x1b[0;32mI (5) es'))).toEqual([])
    expect(lines.push(text('per: ok\x1b[0m\r\nnext'))).toEqual(['I (5) esper: ok'])
  })
})

describe('checkBoardLog', () => {
  it('waits until the screen says something', () => {
    expect(checkBoardLog([], null).every((check) => check.status === 'waiting')).toBe(true)
  })

  it('says which board the screen was built for, since the app has no board picker', () => {
    const checks = checkBoardLog(
      [board('I (688) esper: board devkit-30: 1.9-inch ST7789 on an ESP32 DevKit 30-pin, BLK GPIO 17, button GPIO 16')],
      null,
    )
    expect(checks.find((check) => check.id === 'board')).toMatchObject({
      label: 'Built for the devkit-30 board',
      status: 'ok',
      detail: 'backlight on GPIO 17',
    })
  })

  it('reports a damaged picture and a brownout', () => {
    const checks = checkBoardLog(
      [board('W (500) media: picture is damaged (CRC 0x00000001, expected 0x00000002)'), board('Brownout detector was triggered')],
      null,
    )
    expect(checks.find((check) => check.id === 'picture')?.status).toBe('bad')
    expect(checks.find((check) => check.id === 'crash')?.status).toBe('bad')
  })

  it("doesn't keep old ticks once a Wi-Fi send fails and the test card shows", () => {
    const lines = [
      board('I (412) esper: ESPER player 1.4.0 on a 170x320 screen'),
      board('I (413) esper: board devkit-30: 1.9-inch ST7789 on an ESP32 DevKit 30-pin, BLK GPIO 17, button GPIO 16'),
      board('I (520) media: JPEG, 100 bytes, CRC 0x0000abcd OK'),
      board('I (560) media: drew JPEG 170x320 at (0,0)'),
      board('I (561) esper: backlight on: showing the picture'),
      board('I (33111) wifi:state: run -> init (0x22c0)'),
      board('W (33121) httpd_txrx: httpd_sock_err: error in recv : 113'),
      board('W (33121) web: picture not saved: ESP_FAIL'),
      board('I (33121) esper: no picture yet: showing the test card'),
    ]
    const checks = Object.fromEntries(checkBoardLog(lines, null).map((check) => [check.id, check]))
    expect(checks.picture?.status).toBe('bad')
    expect(checks.drawn?.status).toBe('bad')
    expect(checks.showing).toMatchObject({ label: 'Should be showing the test card', status: 'bad' })
    expect(checks.backlight).toMatchObject({ label: 'Backlight pin set high (GPIO 17)', status: 'ok' })
  })

  it('compares the CRC with what was sent', () => {
    const lines = [board('I (520) media: GIF, 100 bytes, CRC 0x0000abcd OK')]
    expect(checkBoardLog(lines, { crc32: 0xabcd, length: 100 })[2]).toMatchObject({ status: 'ok', label: 'Picture matches what this app sent' })
    expect(checkBoardLog(lines, { crc32: 0xabce, length: 100 })[2]?.status).toBe('bad')
    expect(reportedPicture(lines)).toEqual({ crc32: 0xabcd, length: 100 })
  })

  it("reads the real screen's log lines", () => {
    // From GET /log on the test screen (firmware 1.4.0, devkit-30).
    const lines = [
      'I (688) media: media partition: 2240 KB at 0x1d0000',
      'I (688) esper: ESPER player 1.4.0 on a 170x320 screen',
      'I (688) esper: board devkit-30: 1.9-inch ST7789 on an ESP32 DevKit 30-pin, BLK GPIO 17, button GPIO 16',
      'I (828) media: GIF 170x320 at (0,0)',
      'I (828) media: GIF, 560811 bytes, CRC 0xb70ee8ec OK',
      'I (1068) esper: backlight on: showing the picture',
      'I (3358) wifi:connected with penstamp, aid = 1, channel 11, BW20, bssid = 20:e1:5d:6e:81:08',
      'I (3358) wifi:security: WPA2-PSK, phy: bgn, rssi: -50, cipher(pairwise:0x3, group:0x3), pmf:0',
      'I (7908) network: on Wi-Fi at http://192.168.0.16/ (also http://esper-49f5c0.local/)',
    ].map(board)
    const checks = checkBoardLog(lines, { crc32: 0xb70ee8ec, length: 560811 })
    expect(checks.filter((check) => check.status !== 'ok').map((check) => check.id)).toEqual([])
    expect(screenWifi(lines)).toMatchObject({ network: 'penstamp', connected: true, rssi: -50, url: 'http://192.168.0.16/' })
    expect(lines.filter(isWifiLine).map((line) => line.text.split(' ')[2])).toEqual(['wifi:connected', 'wifi:security:', 'network:'])
  })
})

describe('screenWifi', () => {
  it('follows the hotspot, a failed join and a restart', () => {
    const lines = [
      board('I (650) setup: hotspot on: join "ESPER-49F5C0" (no password), then open http://192.168.4.1/'),
      board('I (9000) network: joining "penstamp"'),
      board('W (12000) network: Wi-Fi "penstamp": wrong password (reason 15)'),
      board('W (39000) network: couldn\'t join "penstamp": wrong password'),
    ]
    expect(screenWifi(lines)).toMatchObject({
      hotspot: { name: 'ESPER-49F5C0', url: 'http://192.168.4.1/' },
      network: 'penstamp',
      connected: false,
    })
    expect(screenWifi(lines)?.problem).toBe("Couldn't join “penstamp”: wrong password.")

    const later = [...lines, board('I (99000) setup: hotspot off')]
    expect(screenWifi(later)?.hotspot).toBeNull()
    expect(screenWifi([...later, board('rst:0x1 (POWERON_RESET),boot:0x17 (SPI_FAST_FLASH_BOOT)')])).toBeNull()
  })

  it('notices a drop', () => {
    const lines = [
      board('I (5671) network: on Wi-Fi at http://192.168.0.16/ (also http://esper-49f5c0.local/)'),
      board('I (33111) wifi:state: run -> init (0x22c0)'),
    ]
    expect(screenWifi(lines)).toMatchObject({ connected: false, url: 'http://192.168.0.16/' })
  })
})
