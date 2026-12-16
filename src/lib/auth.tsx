import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase, rpc } from './supabase'
import { eventModule, type Action, type EventPermission, type Module } from './permissions'

export type StaffUser = {
  id: string; username: string; full_name: string; email: string; contact_number: string | null
  avatar_url: string | null; status: 'pending' | 'active' | 'inactive'; welfare_member_id: string | null
  role_key: string; role_name: string; role_level: number
  must_change_password?: boolean
}
export type Customer = {
  id: string; customer_no: string; full_name: string; email: string; phone: string | null; address: string | null
  member_claim: string | null; welfare_member_id: string | null; member_verified_at: string | null
}
type Access = {
  user: StaffUser | null
  customer: Customer | null
  is_super_admin: boolean
  permissions: string[]
  event_permissions: { event_id: string; permission: string }[]
  positions: { position: string; term: string; end_date: string }[]
}

type AuthCtx = {
  session: Session | null
  loading: boolean
  access: Access | null
  staff: StaffUser | null
  customer: Customer | null
  isSuperAdmin: boolean
  can: (module: Module, action?: Action) => boolean
  canAny: (...pairs: [Module, Action][]) => boolean
  canEvent: (ev: { id: string; kind: string; coordinator_id?: string | null }, perm: EventPermission) => boolean
  hasEventAssignments: boolean
  refresh: () => Promise<void>
  signOut: () => Promise<void>
}

const Ctx = createContext<AuthCtx | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [access, setAccess] = useState<Access | null>(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async (s: Session | null) => {
    if (!s) { setAccess(null); return }
    try { setAccess(await rpc<Access>('my_access')) } catch { setAccess(null) }
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session)
      await load(data.session)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s)
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        setTimeout(() => { void load(s) }, 0) // avoid calling Supabase inside the callback
      }
    })
    return () => sub.subscription.unsubscribe()
  }, [load])

  const value = useMemo<AuthCtx>(() => {
    const perms = new Set(access?.permissions ?? [])
    const isSA = !!access?.is_super_admin
    const evPerms = new Map<string, Set<string>>()
    for (const p of access?.event_permissions ?? []) {
      if (!evPerms.has(p.event_id)) evPerms.set(p.event_id, new Set())
      evPerms.get(p.event_id)!.add(p.permission)
    }
    const can = (m: Module, a: Action = 'view') => isSA || perms.has(`${m}.${a}`)
    // Mirrors public._has_event_permission (the database is the real gatekeeper)
    const canEvent: AuthCtx['canEvent'] = (ev, perm) => {
      if (isSA) return true
      const uid = access?.user?.id
      const mod = eventModule(ev.kind)
      const modCan = (a: Action) => can(mod, a) || can('events', a)
      if (ev.coordinator_id && ev.coordinator_id === uid &&
          ['view', 'manage', 'manage_participants', 'manage_sponsors', 'submit_expenses', 'record_income', 'view_finance'].includes(perm)) return true
      switch (perm) {
        case 'view': if (modCan('view')) return true; break
        case 'manage': case 'manage_participants': if (modCan('edit')) return true; break
        case 'manage_sponsors': if (modCan('edit') || can('sponsors', 'edit')) return true; break
        case 'submit_expenses': if (can('expense_transactions', 'create') && modCan('view')) return true; break
        case 'record_income': if (can('income_transactions', 'create') && modCan('view')) return true; break
        case 'review_expenses': if (can('financial_management', 'approve')) return true; break
        case 'approve_expenses': if (can('expense_approvals', 'approve')) return true; break
        case 'view_finance': if (can('financial_management', 'view') || can('reports', 'view')) return true; break
      }
      const set = evPerms.get(ev.id)
      if (!set) return false
      return perm === 'view' || set.has(perm) || (set.has('manage') && (perm === 'manage_participants' || perm === 'manage_sponsors'))
    }
    return {
      session, loading, access,
      staff: access?.user ?? null,
      customer: access?.customer ?? null,
      isSuperAdmin: isSA,
      can,
      canAny: (...pairs) => pairs.some(([m, a]) => can(m, a)),
      canEvent,
      hasEventAssignments: evPerms.size > 0,
      refresh: () => load(session),
      signOut: async () => { await supabase.auth.signOut(); setAccess(null) },
    }
  }, [session, loading, access, load])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth outside AuthProvider')
  return c
}
