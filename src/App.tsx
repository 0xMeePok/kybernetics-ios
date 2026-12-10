import { Suspense, useEffect } from 'react'
import { onAndroidEvent, callAndroid } from './native/android.ts'
import { addAppLog } from './native/appLog.ts'
import { ON_ANDROID } from './native/platform.ts'
import { platformInfo } from './native/tauri.ts'
import { pageComponent } from './pages.ts'
import { usePage } from './route.ts'

const OS_NAME: Record<string, string> = { macos: 'macOS', android: 'Android', ios: 'iOS', browser: 'a browser (dev)' }

/** Once per app start: say what this is, and on Android log Wi-Fi changes. */
function useAppStart() {
  useEffect(() => {
    void platformInfo().then((info) => {
      addAppLog('app', `Kybernetics ${info.appVersion} on ${OS_NAME[info.os] ?? info.os} ${info.arch}${info.logDir ? `; native log in ${info.logDir}` : ''}`)
    })
    if (!ON_ANDROID) return
    const stop = onAndroidEvent((event) => addAppLog('wifi', event.text, event.level ?? 'info'))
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

function Page() {
  const page = usePage()
  // The same component every time for a page (pages.ts keeps it), so it's never recreated.
  const Shown = pageComponent(page)
  // Pictures and Screens share their code but not what is picked on them.
  // oxlint-disable-next-line react/static-components
  if (page === 'screens') return <Shown key="screens" page="screens" />
  // oxlint-disable-next-line react/static-components
  return <Shown key={page} />
}

export default function App() {
  useAppStart()
  // Only pages opened after the first wait here; page changes are transitions, so the page
  // showing stays up instead.
  return (
    <Suspense fallback={<div className="page" aria-busy="true" />}>
      <Page />
    </Suspense>
  )
}
