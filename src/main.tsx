import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import App from './App'
import {
  markPwaInstalled,
  setDeferredInstallPrompt,
  type BeforeInstallPromptEvent,
} from './core/perfTierStore'
import './styles/theme.css'

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    setDeferredInstallPrompt(event as BeforeInstallPromptEvent)
  })

  window.addEventListener('appinstalled', () => {
    markPwaInstalled()
  })

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Service worker registration is progressive enhancement.
      })
    })
  }
}

const root = document.getElementById('root')
if (!root) throw new Error('GamPo root element is missing')

createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
)
