import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { AuthProvider } from '@/lib/auth'
import { CartProvider } from '@/lib/cart'
import { ConfirmProvider } from '@/components/ui'
import { isConfigured } from '@/lib/supabase'
import App from './App'
import '@fontsource-variable/archivo/wdth.css'
import './index.css'

// After a new version is deployed, a page that is already open may ask for a file that no
// longer exists. Reload once to pick up the new version instead of showing a blank screen.
window.addEventListener('vite:preloadError', (e) => {
  const key = 'uga-arena-reloaded-at'
  const last = Number(sessionStorage.getItem(key) ?? 0)
  if (Date.now() - last > 60_000) { e.preventDefault(); sessionStorage.setItem(key, String(Date.now())); location.reload() }
})

// coming back to a tab that was left open loads the latest records, so it never keeps showing an old list
const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 30_000 } } })

function NotConfigured() {
  return (
    <div className="mx-auto max-w-lg p-10 text-sm">
      <h1 className="mb-2 text-xl font-semibold">UGA Arena is not configured</h1>
      <p>Create <code>.env.local</code> from <code>.env.example</code> with your Supabase URL and publishable key, then restart <code>npm run dev</code>.</p>
    </div>
  )
}

// a shared code file of an older version is gone after a deploy: reload once to get the new version
window.addEventListener('vite:preloadError', (e) => {
  if (sessionStorage.getItem('arena.reloadedFor') === location.pathname) return
  e.preventDefault()
  sessionStorage.setItem('arena.reloadedFor', location.pathname)
  location.reload()
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isConfigured ? (
      <QueryClientProvider client={qc}>
        <BrowserRouter>
          <AuthProvider>
            <CartProvider>
              <ConfirmProvider>
                <App />
                <Toaster richColors position="top-right" closeButton toastOptions={{ style: { borderRadius: 14, fontFamily: 'var(--font-sans)' } }} />
              </ConfirmProvider>
            </CartProvider>
          </AuthProvider>
        </BrowserRouter>
      </QueryClientProvider>
    ) : <NotConfigured />}
  </StrictMode>,
)
