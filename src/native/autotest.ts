import { applyPalette, GIFEncoder, quantize } from 'gifenc'
import { BUILT_IN_PROMPTS } from '../bottle/decks.ts'
import { packBottle } from '../bottle/bottleCore.ts'
import { calloutPicture } from '../callout.ts'
import { prepareDeviceAsset, type FlashSource } from '../flash/deviceAsset.ts'
import { saveKnownDevice } from '../flash/deviceStore.ts'
import { BOTTLE_TYPE, GUESS_TYPE, packMediaImage, readMediaHeader, SCENE_TYPE, SHOTS_TYPE } from '../flash/mediaImage.ts'
import { rememberScreen } from '../flash/screens.ts'
import { reportedPicture, LineBuffer, type LogLine } from '../flash/serialLog.ts'
import { scanNetworks, sendWifiDetails, setupBase, setupStatus } from '../flash/setup.ts'
import { findScreen, readLog, screenAddress, sendToScreen } from '../flash/wifi.ts'
import { mediaBudget } from '../flashLayout.ts'
import { BUILT_IN_DECKS } from '../guess/decks.ts'
import { packGuess } from '../guess/guessCore.ts'
import { navigate } from '../route.ts'
import { SCREEN, SCREEN_ID } from '../screens.ts'
import { packShots } from '../shots/shotsCore.ts'
import { newDesign } from '../text/design.ts'
import { loadFont } from '../text/fonts.ts'
import { packDesign } from '../text/pack.ts'
import { buildScene } from '../text/render.ts'
import { callAndroid } from './android.ts'
import { addAppLog, formatAppLog } from './appLog.ts'
import { startDiscovery, stopDiscovery, onDiscovery } from './discovery.ts'
import { exportText } from './files.ts'
import { IN_APP, invoke } from './tauri.ts'

/**
 * An opt-in smoke test for checking a build without tapping through it: it makes each kind of
 * screen with the same code the pages use, sends it over Wi-Fi, and reads the screen's log back.
 * It does nothing unless it is asked for:
 *
 *   Android:  adb shell am start -n io.github.espermagician/.MainActivity --es autotest '{"screen":"10.0.2.2"}'
 *   iOS:      xcrun simctl launch booted io.github.kybernetics --autotest '{"screen":"127.0.0.1"}'
 *   desktop:  ESPER_AUTOTEST='{"screen":"127.0.0.1"}' <the app's binary>
 *
 * Plan fields (all optional): discovery (seconds to look with Bonjour), screen (address to
 * connect to), send (any of "callout", "upload", "gif", "text", "shots", "forehead", "bottle"),
 * brightness (percent), setup (the address of a mock screen in set-up mode), exportLogs, quit.
 * Every step lands in the app log as "autotest: …", and so in the native log / logcat / Console.
 */
export type AutotestPlan = {
  discovery?: number
  screen?: string
  send?: string[]
  brightness?: number
  setup?: string
  exportLogs?: boolean
  quit?: boolean
}

let started = false

async function readPlan(): Promise<AutotestPlan | null> {
  let raw: string | null = null
  const android = callAndroid((bridge) => bridge.autotest())
  if (android) raw = typeof android.plan === 'string' && android.plan ? android.plan : null
  else if (IN_APP) raw = await invoke<string | null>('autotest_plan').catch(() => null)
  if (!raw) return null
  try {
    return JSON.parse(raw) as AutotestPlan
  } catch {
    addAppLog('app', `autotest: the plan isn't JSON: ${raw}`, 'error')
    return null
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** A 480×640 test picture, as if someone had picked it. */
async function madeUpPicture(): Promise<Blob> {
  const canvas = new OffscreenCanvas(480, 640)
  const context = canvas.getContext('2d')!
  const gradient = context.createLinearGradient(0, 0, 480, 640)
  gradient.addColorStop(0, '#d9f24b')
  gradient.addColorStop(1, '#8c2e28')
  context.fillStyle = gradient
  context.fillRect(0, 0, 480, 640)
  context.fillStyle = '#111111'
  context.font = 'bold 56px system-ui, sans-serif'
  context.fillText('autotest', 110, 330)
  return canvas.convertToBlob({ type: 'image/png' })
}

/** A two-frame 120×200 GIF, made here with gifenc. */
function madeUpGif(): Blob {
  const gif = GIFEncoder()
  for (const color of ['#d9f24b', '#8c2e28']) {
    const canvas = new OffscreenCanvas(120, 200)
    const context = canvas.getContext('2d')!
    context.fillStyle = color
    context.fillRect(0, 0, 120, 200)
    context.fillStyle = '#111111'
    context.fillRect(30, 60, 60, 80)
    const { data } = context.getImageData(0, 0, 120, 200)
    const palette = quantize(data, 16)
    gif.writeFrame(applyPalette(data, palette), 120, 200, { palette, delay: 200 })
  }
  gif.finish()
  return new Blob([gif.bytes().slice().buffer], { type: 'image/gif' })
}

const ready = (bytes: Uint8Array, type: string): FlashSource => ({ kind: 'ready', blob: new Blob([bytes.slice().buffer], { type }), type })

/** What each page would send, made by the same code. */
async function sourceFor(what: string): Promise<FlashSource> {
  switch (what) {
    case 'callout':
      return { kind: 'convert', blob: await calloutPicture(SCREEN, 0), animated: false, crop: null }
    case 'upload':
      return { kind: 'convert', blob: await madeUpPicture(), animated: false, crop: null }
    case 'gif':
      return { kind: 'convert', blob: madeUpGif(), animated: true, crop: null }
    case 'text': {
      const design = newDesign(SCREEN)
      await Promise.all(design.layers.flatMap((layer) => (layer.kind === 'text' ? [loadFont(layer.font)] : [])))
      const { payload } = packDesign(buildScene(design, new Map(), SCREEN), mediaBudget(SCREEN_ID))
      return ready(payload, SCENE_TYPE)
    }
    case 'shots':
      return ready(packShots(3, Math.floor(Date.now() / 1000)), SHOTS_TYPE)
    case 'forehead':
      return ready(packGuess({ turn: 1, seconds: 60, decks: [BUILT_IN_DECKS[0]!] }), GUESS_TYPE)
    case 'bottle': {
      const family = BUILT_IN_PROMPTS.filter((deck) => deck.rating === 'family')
      const truths = family.filter((deck) => deck.kind === 'truth').flatMap((deck) => deck.prompts)
      const dares = family.filter((deck) => deck.kind === 'dare').flatMap((deck) => deck.prompts)
      return ready(packBottle(truths, dares), BOTTLE_TYPE)
    }
    default:
      throw new Error(`autotest doesn't know how to make "${what}"`)
  }
}

export async function runAutotest() {
  if (started) return
  started = true
  const plan = await readPlan()
  if (!plan) return
  let problems = 0
  const say = (text: string, ok = true) => {
    if (!ok) problems++
    addAppLog('app', `autotest: ${text}`, ok ? 'info' : 'error')
  }
  say(`starting ${JSON.stringify(plan)}`)
  await wait(1000)

  if (plan.discovery) {
    const found = new Map<string, string>()
    const stop = onDiscovery((event) => {
      if (event.kind === 'resolved' && event.esper) found.set(event.host, event.addresses.join(','))
    })
    await startDiscovery()
    await wait(plan.discovery * 1000)
    stop()
    await stopDiscovery()
    say(`Bonjour found ${found.size ? [...found].map(([host, at]) => `${host} (${at})`).join('; ') : 'nothing'}`, found.size > 0)
  }

  const url = plan.screen ? screenAddress(plan.screen) : null
  let device: { url: string; localUrl: string | null; savedAt: number } | null = null
  if (url) {
    try {
      const found = await findScreen(url, SCREEN)
      device = { url: found.url, localUrl: found.localUrl, savedAt: Date.now() }
      saveKnownDevice(device)
      rememberScreen(device, found.info.hostname ?? undefined)
      say(`connected to ${url}: ${found.info.firmware} ${found.info.version}, ${found.info.screen?.width}×${found.info.screen?.height}`)
      navigate('logs')
    } catch (error) {
      say(`couldn't connect to ${plan.screen}: ${error instanceof Error ? error.message : String(error)}`, false)
    }
  }

  for (const what of device ? (plan.send ?? []) : []) {
    const started = Date.now()
    try {
      const asset = await prepareDeviceAsset(await sourceFor(what), SCREEN, mediaBudget(SCREEN_ID))
      const image = packMediaImage(asset.kind, asset.bytes, SCREEN, plan.brightness)
      const header = readMediaHeader(image)!
      const before = (await readLog(device!, 0)).next
      await sendToScreen(device!, image, SCREEN)
      await wait(1500)
      const chunk = await readLog(device!, before)
      const lines: LogLine[] = new LineBuffer().push(chunk.text).map((text) => ({ source: 'board', text }))
      const reported = reportedPicture(lines)
      const matches = reported !== null && reported !== 'none' && reported.crc32 === header.crc32 && reported.length === header.length
      say(
        `${what}: sent ${header.kind}, ${header.length} bytes, CRC 0x${header.crc32.toString(16).padStart(8, '0')} in ${Date.now() - started} ms; ` +
          `the screen's log ${matches ? 'reports the same CRC' : `says: ${lines.map((line) => line.text).join(' | ') || 'nothing'}`}`,
        matches,
      )
    } catch (error) {
      say(`${what}: not sent: ${error instanceof Error ? error.message : String(error)}`, false)
    }
  }

  const base = plan.setup ? setupBase(plan.setup) : null
  if (base) {
    try {
      const status = await setupStatus(base)
      say(`set-up mode: ${status.setup ? `${status.hotspot} is in set-up mode` : 'not in set-up mode'}`, status.setup)
      const networks = await scanNetworks(base)
      say(`networks: ${networks.map((net) => net.ssid).join(', ')}`, networks.length > 0)
      for (const [password, want] of [
        ['not-the-password', 'failed'],
        ['esper1234', 'joined'],
      ] as const) {
        await sendWifiDetails(base, 'HomeWiFi', password)
        let state = 'joining'
        for (let i = 0; i < 40 && state === 'joining'; i++) {
          await wait(1000)
          const now = await setupStatus(base).catch(() => null)
          if (now) state = now.state === 'failed' ? `failed (${now.problem})` : now.state === 'joined' ? `joined (${now.url})` : now.state
        }
        say(`HomeWiFi with ${want === 'joined' ? 'the right' : 'a wrong'} password: ${state}`, state.startsWith(want))
      }
    } catch (error) {
      say(`set-up failed: ${error instanceof Error ? error.message : String(error)}`, false)
    }
  }

  if (plan.exportLogs) {
    try {
      const saved = await exportText('app-log', formatAppLog())
      say(`exported the app log to ${saved.path}`)
    } catch (error) {
      say(`exporting failed: ${String(error)}`, false)
    }
  }

  say(`finished with ${problems} problem${problems === 1 ? '' : 's'}`, problems === 0)
  if (plan.quit && IN_APP && !callAndroid((bridge) => bridge.status())) {
    await wait(500)
    await invoke('exit_app').catch(() => {})
  }
}
