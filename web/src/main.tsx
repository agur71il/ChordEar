import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { initAnalytics } from './analytics'
import { initI18n } from './i18n'
import App from './App'
import { demoApi } from './api/demo'
import { createHttpApi } from './api/http'
import { UpdateBanner } from './components/UpdateBanner'
import { UpdateProvider } from './components/UpdateProvider'
import { recordMicrophone } from './hooks/recorder'
import { isStandalone } from './platform'
import { requestPersistentStorage } from './storage'

initI18n('he')
void initAnalytics()

// The installed app is where users keep their songs: ask the browser not to evict its storage.
if (isStandalone()) void requestPersistentStorage()

const demo = import.meta.env.VITE_DEMO === '1' || new URLSearchParams(window.location.search).has('demo')
const api = demo ? demoApi : createHttpApi(import.meta.env.VITE_API_BASE ?? '')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <UpdateProvider>
      <App api={api} record={recordMicrophone} />
      <UpdateBanner />
    </UpdateProvider>
  </StrictMode>,
)
