import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { initI18n } from './i18n'
import App from './App'
import { demoApi } from './api/demo'
import { recordMicrophone } from './hooks/recorder'

initI18n('he')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App api={demoApi} record={recordMicrophone} />
  </StrictMode>,
)
