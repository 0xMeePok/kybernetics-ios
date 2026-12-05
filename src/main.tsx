import './moveOldSettings.ts'
import '@fontsource/dm-mono/400.css'
import '@fontsource/dm-mono/500.css'
import '@fontsource/dm-sans/400.css'
import '@fontsource/dm-sans/500.css'
import '@fontsource/dm-sans/700.css'
import '@fontsource/instrument-serif/400.css'
import '@fontsource/instrument-serif/400-italic.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { readKnownDevice } from './flash/deviceStore.ts'
import { rememberScreen } from './flash/screens.ts'

// A screen remembered by the first version of this app (moved to its new name by
// moveOldSettings.ts) joins the list of screens sends can go to.
const known = readKnownDevice()
if (known) rememberScreen(known)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
