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

const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false, staleTime: 30_000 } } })

function NotConfigured() {
  return (
    <div className="mx-auto max-w-lg p-10 text-sm">
      <h1 className="mb-2 text-xl font-semibold">WelfareHub is not configured</h1>
      <p>Create <code>.env.local</code> from <code>.env.example</code> with your Supabase URL and publishable key, then restart <code>npm run dev</code>.</p>
    </div>
  )
}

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
