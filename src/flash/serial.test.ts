import { describe, expect, it } from 'vitest'
import { parseManifest } from './firmware.ts'
import { checkBoardLog, LineBuffer } from './serialLog.ts'

const text = (value: string) => new TextEncoder().encode(value)


describe('LineBuffer', () => {
  it('joins chunks into lines and drops colour codes', () => {
    const lines = new LineBuffer()
    expect(lines.push(text('\x1b[0;32mI (5) es'))).toEqual([])
    expect(lines.push(text('per: ok\x1b[0m\r\nnext'))).toEqual(['I (5) esper: ok'])
  })
})

describe('checkBoardLog', () => {
  const board = (line: string) => ({ source: 'board' as const, text: line })

  it('waits until the screen says something', () => {
    expect(checkBoardLog([], null).every((check) => check.status === 'waiting')).toBe(true)
  })

  it('reports a damaged picture and a brownout', () => {
    const checks = checkBoardLog(
      [
        board('W (500) media: picture is damaged (CRC 0x00000001, expected 0x00000002)'),
        board('Brownout detector was triggered'),
      ],
      null,
    )
    expect(checks.find((check) => check.id === 'picture')?.status).toBe('bad')
    expect(checks.find((check) => check.id === 'crash')?.status).toBe('bad')
  })

  it("doesn't keep old ticks once a Wi-Fi send fails and the test card shows", () => {
    const lines = [
      board('I (412) esper: ESPER player 1.1.1 on a 170x320 screen'),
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
    // The pin was set high at start-up and stays high; that's all the ESP32 can say about it.
    expect(checks.backlight).toMatchObject({ label: 'Backlight pin set high (GPIO 17)', status: 'ok' })
  })

  it('reads which board it was built for, from players with and without a button', () => {
    const built = (line: string) => checkBoardLog([board(line)], { board: 'devkit-30' } as Parameters<typeof checkBoardLog>[1]).find((check) => check.id === 'board')
    expect(built('I (413) esper: board devkit-30: 1.9-inch ST7789 on an ESP32 DevKit 30-pin, BLK GPIO 17')).toMatchObject({
      status: 'ok',
      detail: 'devkit-30: backlight on GPIO 17',
    })
    expect(built('I (413) esper: board devkit-30: 1.9-inch ST7789 on an ESP32 DevKit 30-pin, BLK GPIO 17, button GPIO 16')).toMatchObject({
      status: 'ok',
      detail: 'devkit-30: backlight on GPIO 17',
    })
  })

  it('reads a C3 Super Mini build, and flags it on a DevKit', () => {
    const line = board('I (290) esper: board c3-mini: 1.9-inch ST7789 on an ESP32-C3 Super Mini, BLK GPIO 5')
    const built = (expected: 'c3-mini' | 'devkit-30') =>
      checkBoardLog([line], { board: expected } as Parameters<typeof checkBoardLog>[1]).find((check) => check.id === 'board')
    expect(built('c3-mini')).toMatchObject({ status: 'ok', detail: 'c3-mini: backlight on GPIO 5' })
    expect(built('devkit-30')).toMatchObject({ status: 'bad', label: 'Built for c3-mini, not devkit-30' })
  })

  it('compares the CRC with what was sent', () => {
    const lines = [board('I (520) media: GIF, 100 bytes, CRC 0x0000abcd OK')]
    expect(checkBoardLog(lines, { board: null, crc32: 0xabcd, length: 100 })[2]?.status).toBe('ok')
    expect(checkBoardLog(lines, { board: null, crc32: 0xabce, length: 100 })[2]?.status).toBe('bad')
  })
})

describe('parseManifest', () => {
  const manifest = {
    name: 'ESPER player',
    version: '1.1.0',
    board: 'devkit-38',
    mediaOffset: 0xf0000,
    builds: [{ chipFamily: 'ESP32', parts: [{ path: 'a.bin', offset: 0x1000, size: 1, sha256: '' }] }],
  }

  it('refuses firmware built for the other board', () => {
    expect(() => parseManifest(manifest, 'devkit-30')).toThrow(/wrong one/)
    expect(parseManifest(manifest, 'devkit-38').board).toBe('devkit-38')
  })
})
