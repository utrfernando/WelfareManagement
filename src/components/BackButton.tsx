import { useLocation, useNavigate } from 'react-router-dom'
import { ChevronLeft } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Pages that are a starting point and get no Back button. */
const HOMES = new Set(['/', '/admin'])

/** The page one level up, used when there is no earlier page in this tab (e.g. a shared link was opened). */
function parentOf(path: string) {
  const parts = path.replace(/\/+$/, '').split('/').filter(Boolean)
  if (parts[0] === 'admin' && (parts[1] === 'login' || parts[1] === 'reset-password')) return '/'
  if (parts[0] === 'admin') return parts.length > 2 ? '/' + parts.slice(0, -1).join('/') : '/admin'
  if (parts[0] === 'shop' && parts.length > 1) return '/shop'
  if (parts[0] === 'events' && parts.length > 1) return '/events'
  return '/'
}

export const hasBack = (pathname: string) => !HOMES.has(pathname.replace(/\/+$/, '') || '/')

/** "‹ Back": returns to the previous page in this tab, or one level up if the page was opened directly. */
export function BackButton({ className, dark }: { className?: string; dark?: boolean }) {
  const nav = useNavigate()
  const { pathname } = useLocation()
  if (!hasBack(pathname)) return null
  // react-router stores how many in-app pages came before this one
  const canGoBack = ((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0
  return (
    <button type="button" onClick={() => (canGoBack ? nav(-1) : nav(parentOf(pathname)))}
      className={cn('inline-flex items-center gap-1 rounded-full py-1.5 pr-3.5 pl-2 text-[13px] font-semibold transition-colors cursor-pointer print:hidden',
        dark ? 'bg-white/10 text-white hover:bg-white/20' : 'bg-white text-ink hover:bg-ink hover:text-white', className)}>
      <ChevronLeft className="size-4" />Back
    </button>
  )
}
