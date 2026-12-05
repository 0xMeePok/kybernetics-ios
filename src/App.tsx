import { useEffect } from 'react'
import PicturesPage from './PicturesPage.tsx'
import LogsPage from './components/app/LogsPage.tsx'
import ScreenPage from './components/app/ScreenPage.tsx'
import SetupPage from './components/app/SetupPage.tsx'
import BottlePage from './components/bottle/BottlePage.tsx'
import GuessPage from './components/guess/GuessPage.tsx'
import ShotsPage from './components/shots/ShotsPage.tsx'
import TextPage from './components/text/TextPage.tsx'
import HomePage from './components/home/HomePage.tsx'
import { callAndroid, onAndroidEvent } from './native/android.ts'
import { addAppLog } from './native/appLog.ts'
import { runAutotest } from './native/autotest.ts'
import { ON_ANDROID } from './native/platform.ts'
import { platformInfo } from './native/tauri.ts'
import { usePage } from './route.ts'

const OS_NAME: Record<string, string> = { macos: 'macOS', android: 'Android', ios: 'iOS', browser: 'a browser (dev)' }

/** Once per app start: say what this is, and on Android hold a multicast lock and log Wi-Fi changes. */
function useAppStart() {
  useEffect(() => {
    void platformInfo().then((info) => {
      addAppLog('app', `Kybernetics ${info.appVersion} on ${OS_NAME[info.os] ?? info.os} ${info.arch}${info.logDir ? `; native log in ${info.logDir}` : ''}`)
    })
    void runAutotest()
    if (!ON_ANDROID) return
    const stop = onAndroidEvent((event) => addAppLog('wifi', event.text, event.level ?? 'info'))
    const lock = callAndroid((bridge) => bridge.multicastLock(true))
    if (lock) addAppLog('wifi', lock.ok ? `multicast lock held (for Bonjour): ${lock.detail ?? ''}` : `no multicast lock: ${lock.detail}`, lock.ok ? 'info' : 'warn')
    const state = callAndroid((bridge) => bridge.status())
    if (state) {
      // What happened before the page was ready (Wi-Fi up, binding) comes with the status.
      const recent = Array.isArray(state.recent) ? (state.recent as string[]) : []
      for (const line of recent) addAppLog('wifi', line, 'info', false)
      const { recent: _recent, ...rest } = state
      addAppLog('wifi', `network now: ${JSON.stringify(rest)}`)
    }
    return stop
  }, [])
}

export default function App() {
  const page = usePage()
  useAppStart()
  // A page of its own each: what is picked on one doesn't carry over to the other.
  if (page === 'home') return <HomePage />
  if (page === 'screens') return <PicturesPage key="screens" page="screens" />
  if (page === 'text') return <TextPage />
  if (page === 'shots') return <ShotsPage />
  if (page === 'forehead') return <GuessPage />
  if (page === 'bottle') return <BottlePage />
  if (page === 'screen') return <ScreenPage />
  if (page === 'setup') return <SetupPage />
  if (page === 'logs') return <LogsPage />
  return <PicturesPage key="pictures" />
}
