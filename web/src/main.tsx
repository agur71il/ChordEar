import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { initI18n } from './i18n'
import App from './App'
import { demoApi } from './api/demo'
import { createHttpApi } from './api/http'
import { recordMicrophone } from './hooks/recorder'

initI18n('he')

const demo = import.meta.env.VITE_DEMO === '1' || new URLSearchParams(window.location.search).has('demo')
const api = demo ? demoApi : createHttpApi(import.meta.env.VITE_API_BASE ?? '')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App api={api} record={recordMicrophone} />
  </StrictMode>,
)
