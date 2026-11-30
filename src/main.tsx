import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App.tsx'

registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    // Check on every launch, including when the browser resumes a cached PWA.
    void registration?.update().catch(() => { /* The next launch will retry. */ })
  },
})

window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase()
  const isRefreshShortcut =
    key === 'f5' || ((event.ctrlKey || event.metaKey) && key === 'r')

  if (isRefreshShortcut) {
    event.preventDefault()
  }
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
