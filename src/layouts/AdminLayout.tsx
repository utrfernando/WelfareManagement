import { useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  ArrowUpRight, Bell, Building2, HandCoins, Boxes, CalendarDays, ChevronDown, ChevronLeft, ClipboardCheck, CreditCard, Crown, FileBarChart, HeartHandshake, KeyRound, LayoutDashboard,
  LogOut, Megaphone, Menu, Network, Package, Receipt, ScrollText, Settings, ShieldCheck, ShoppingBag, Store, Swords, Trophy, User, UserCog, Users, Wallet, X,
} from 'lucide-react'
import { useAuth } from '@/lib/auth'
import { supabase, rpc } from '@/lib/supabase'
import { Avatar, Dropdown } from '@/components/ui'
import { Logo } from '@/components/Logo'
import { BackButton } from '@/components/BackButton'
import { ChangePasswordGate } from '@/components/UserPasswords'
import { PropertySwitcher } from '@/components/Property'
import { cn } from '@/lib/utils'
import { useOrgName } from '@/lib/hooks'

type NavItem = { to: string; label: string; icon: React.ComponentType<{ className?: string }>; show: boolean; badge?: number | null }

export default function AdminLayout() {
  const auth = useAuth()
  const { can, canAny, staff, isSuperAdmin, hasEventAssignments, access, viewProperty } = auth
  const [open, setOpen] = useState(false)
  const loc = useLocation()
  const nav = useNavigate()
  const org = useOrgName()
  useEffect(() => setOpen(false), [loc.pathname])
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

  // once per session: last login + daily reminders (upcoming events, term expiry, stale orders)
  useEffect(() => {
    const k = 'wh-daily-' + new Date().toDateString()
    if (!sessionStorage.getItem(k)) {
      sessionStorage.setItem(k, '1')
      void rpc('touch_last_login').catch(() => {})
      void rpc('run_daily_checks').catch(() => {})
    }
  }, [])

  const unread = useQuery({
    queryKey: ['notif-unread'],
    queryFn: async () => (await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)).count ?? 0,
    refetchInterval: 60_000,
  })
  const stats = useQuery({ queryKey: ['dashboard-stats', viewProperty], queryFn: () => rpc<Record<string, number | null>>('dashboard_stats', { p_property: viewProperty }), refetchInterval: 120_000 })

  const anyEvents = canAny(['events', 'view'], ['awurudu', 'view'], ['uga_battle', 'view']) || hasEventAssignments
  const groups: { title: string; items: NavItem[] }[] = [
    { title: 'Overview', items: [
      { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, show: can('dashboard') },
      { to: '/admin/notifications', label: 'Notifications', icon: Bell, show: true, badge: unread.data },
    ] },
    { title: 'Welfare', items: [
      { to: '/admin/members', label: 'Members', icon: HeartHandshake, show: can('members') },
      { to: '/admin/committees', label: 'Annual Committees', icon: ClipboardCheck, show: can('committees') },
      { to: '/admin/organisation', label: 'Organisation Chart', icon: Network, show: true },
      { to: '/admin/notices', label: 'Notice Board', icon: Megaphone, show: can('committees') },
    ] },
    { title: 'Events', items: [
      { to: '/admin/events', label: 'All Events', icon: CalendarDays, show: anyEvents },
      { to: '/admin/events?kind=awurudu', label: 'Awurudu Uthsawaya', icon: Trophy, show: can('awurudu') || can('events') || hasEventAssignments },
      { to: '/admin/events?kind=sports', label: 'UGA Battle', icon: Swords, show: can('uga_battle') || can('events') || hasEventAssignments },
    ] },
    { title: 'Finance', items: [
      { to: '/admin/finance', label: 'Transactions', icon: Wallet, show: canAny(['financial_management', 'view'], ['income_transactions', 'view'], ['expense_transactions', 'view'], ['expense_transactions', 'create'], ['income_transactions', 'create']) },
      { to: '/admin/approvals', label: 'Approvals', icon: ClipboardCheck, show: canAny(['financial_management', 'approve'], ['expense_approvals', 'view'], ['expense_approvals', 'approve'], ['income_transactions', 'approve']),
        badge: (stats.data?.to_review ?? 0) + (stats.data?.to_approve ?? 0) || null },
      { to: '/admin/reports', label: 'Reports', icon: FileBarChart, show: canAny(['reports', 'view'], ['financial_management', 'view']) },
    ] },
    { title: 'Merchandise', items: [
      { to: '/admin/sales', label: 'Staff Sales', icon: HandCoins, show: can('orders') },
      { to: '/admin/products', label: 'Products', icon: Package, show: can('merchandise') },
      { to: '/admin/orders', label: 'Orders', icon: ShoppingBag, show: can('orders'), badge: stats.data?.open_orders || null },
      { to: '/admin/payments', label: 'Payments', icon: CreditCard, show: can('payments'), badge: stats.data?.payments_to_verify || null },
      { to: '/admin/inventory', label: 'Inventory', icon: Boxes, show: can('inventory'), badge: stats.data?.low_stock || null },
    ] },
    { title: 'Administration', items: [
      { to: '/admin/users', label: 'Users', icon: Users, show: can('user_management') },
      { to: '/admin/access', label: 'Access Control', icon: KeyRound, show: isSuperAdmin },
      { to: '/admin/properties', label: 'Properties', icon: Building2, show: isSuperAdmin },
      { to: '/admin/audit', label: 'Audit Log', icon: ScrollText, show: can('audit_logs') },
      { to: '/admin/settings', label: 'Settings', icon: Settings, show: can('system_settings') },
    ] },
  ]

  const sidebar = (
    <div className="relative flex h-full flex-col overflow-hidden bg-ink text-white/70">
      <Link to="/admin" className="relative flex items-center gap-3 px-6 pt-7 pb-7">
        <Logo />
        <div className="min-w-0">
          <p className="font-display text-[19px] leading-tight font-extrabold text-white">UGA Arena</p>
          <p className="truncate text-xs text-white/45">{org === 'UGA Arena' ? 'Staff welfare association' : org}</p>
        </div>
      </Link>
      <nav className="relative flex-1 space-y-6 overflow-y-auto px-3 pb-6 [scrollbar-color:rgb(255_255_255/0.15)_transparent] [scrollbar-width:thin]" aria-label="Main">
        {groups.map((g) => {
          const items = g.items.filter((i) => i.show)
          if (!items.length) return null
          return (
            <div key={g.title}>
              <p className="px-3 pb-2 text-[11px] font-semibold text-white/35">{g.title}</p>
              <div className="space-y-0.5">
                {items.map((i) => {
                  const active = i.to.includes('?') ? loc.pathname + loc.search === i.to : undefined
                  return (
                    <NavLink key={i.to} to={i.to} end={i.to === '/admin' || i.to === '/admin/events'}
                      className={({ isActive }) => {
                        const on = active ?? (isActive && !loc.search.includes('kind='))
                        return cn('group relative flex items-center gap-3 rounded-full px-3.5 py-2 text-[13.5px] font-medium transition-colors',
                          on ? 'bg-gold-400 font-semibold text-ink' : 'hover:bg-white/[0.07] hover:text-white')
                      }}>
                      {({ isActive }) => {
                        const on = active ?? (isActive && !loc.search.includes('kind='))
                        return <>
                          <i.icon className={cn('size-[18px] shrink-0', on ? 'text-ink' : 'text-white/45 group-hover:text-white')} />
                          <span className="flex-1 truncate">{i.label}</span>
                          {!!i.badge && <span className={cn('min-w-5 rounded-full px-1.5 text-center text-[11px] leading-5 font-bold', on ? 'bg-ink text-white' : 'bg-gold-400 text-ink')}>{i.badge}</span>}
                        </>
                      }}
                    </NavLink>
                  )
                })}
              </div>
            </div>
          )
        })}
      </nav>
      <div className="relative p-3">
        <a href="/" className="flex items-center gap-2.5 rounded-2xl bg-white/[0.07] px-4 py-3 text-[13px] font-semibold text-white transition-colors hover:bg-white/[0.12]">
          <Store className="size-4 text-gold-400" /> <span className="flex-1">Public site & store</span><ArrowUpRight className="size-4" />
        </a>
      </div>
    </div>
  )

  return (
    <div className="min-h-screen lg:pl-[17rem] print:min-h-0 print:pl-0">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[17rem] lg:block print:hidden">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden print:hidden">
          <div className="absolute inset-0 animate-fade-in bg-ink/60" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72">{sidebar}
            <button className="absolute right-3 top-7 rounded-full p-1.5 text-white/70 hover:bg-white/10 hover:text-white cursor-pointer" onClick={() => setOpen(false)} aria-label="Close menu"><X className="size-5" /></button>
          </aside>
        </div>
      )}
      <header className="sticky top-0 z-30 flex h-[68px] print:hidden items-center gap-3 bg-paper px-4 sm:px-8">
        <button className="rounded-full p-2 hover:bg-ink/[0.06] lg:hidden cursor-pointer" onClick={() => setOpen(true)} aria-label="Open menu"><Menu className="size-5" /></button>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {access?.positions?.length ? (
            <span className="inline-flex min-w-0 items-center gap-2 truncate rounded-full bg-gold-300 px-3.5 py-1.5 text-xs font-semibold text-ink">
              <Crown className="size-3.5 shrink-0" /><span className="truncate">{access.positions.map((p) => p.position).join(', ')} · {access.positions[0]!.term}</span>
            </span>
          ) : staff?.role_name && (
            <span className="inline-flex items-center gap-2 rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-white">
              <ShieldCheck className="size-3.5" />{staff.role_name}
            </span>
          )}
          <PropertySwitcher />
          <span className="hidden truncate text-[13px] font-medium text-stone-500 xl:inline">{today}</span>
        </div>
        <Link to="/admin/notifications" className="relative flex size-10 items-center justify-center rounded-full bg-white text-ink transition-colors hover:bg-ink hover:text-white" aria-label="Notifications">
          <Bell className="size-[18px]" />
          {!!unread.data && <span className="absolute -right-0.5 -top-0.5 flex min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[10px] leading-[18px] font-bold text-white">{unread.data > 99 ? '99+' : unread.data}</span>}
        </Link>
        <Dropdown trigger={
          <button className="flex items-center gap-2.5 rounded-full bg-white p-1 pr-3 transition-colors hover:bg-ink/[0.06] cursor-pointer">
            <Avatar name={staff?.full_name} url={staff?.avatar_url} size={32} />
            <span className="hidden text-left leading-tight sm:block">
              <span className="block text-[13px] font-semibold text-ink">{staff?.full_name}</span>
              <span className="block text-[11px] text-stone-500">{staff?.email}</span>
            </span>
            <ChevronDown className="hidden size-4 text-stone-500 sm:block" />
          </button>}
          items={[
            { label: <><User />My profile</>, onSelect: () => nav('/admin/profile') },
            { label: <><UserCog />{staff?.role_name}</>, onSelect: () => nav('/admin/profile') },
            { label: <><Receipt />Organisation chart</>, onSelect: () => nav('/admin/organisation') },
            'sep',
            { label: <><LogOut />Sign out</>, onSelect: async () => { await auth.signOut(); nav('/admin/login') }, danger: true },
          ]} />
      </header>
      <main key={loc.pathname} className="mx-auto max-w-7xl animate-fade-in px-4 py-6 sm:px-8 lg:pt-8 lg:pb-12 print:max-w-none print:animate-none print:p-0"><BackButton className="mb-4 flex w-fit" /><Outlet /></main>
      <ChangePasswordGate />
    </div>
  )
}

export function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className="mb-3 inline-flex items-center gap-1 rounded-full bg-white py-1 pr-3 pl-1.5 text-[13px] font-semibold text-ink transition-colors hover:bg-ink hover:text-white">
      <ChevronLeft className="size-4" />{label}
    </Link>
  )
}
