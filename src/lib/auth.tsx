import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Session } from '@supabase/supabase-js'
import { supabase, rpc } from './supabase'
import { eventModule, type Action, type EventPermission, type Module } from './permissions'

export type StaffUser = {
  id: string; username: string; full_name: string; email: string; contact_number: string | null
  avatar_url: string | null; status: 'pending' | 'active' | 'inactive'; welfare_member_id: string | null
  role_key: string; role_name: string; role_level: number
  must_change_password?: boolean
  property_id?: string; all_properties?: boolean
}
export type Property = { id: string; code: string; name: string; kind: 'group' | 'head_office' | 'property' }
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
  property?: Property | null
  all_properties?: boolean
  properties?: Property[]
}
const VIEW_KEY = 'arena.viewProperty'

type AuthCtx = {
  session: Session | null
  loading: boolean
  access: Access | null
  staff: StaffUser | null
  customer: Customer | null
  isSuperAdmin: boolean
  can: (module: Module, action?: Action) => boolean
  canAny: (...pairs: [Module, Action][]) => boolean
  canEvent: (ev: { id: string; kind: string; coordinator_id?: string | null; property_id?: string | null }, perm: EventPermission) => boolean
  /** the person's own property */
  property: Property | null
  /** properties the person can see (one for most people) */
  properties: Property[]
  multiProperty: boolean
  /** property chosen in the header switcher; null = all properties I can see */
  viewProperty: string | null
  setViewProperty: (id: string | null) => void
  /** property to preselect in new-record forms */
  defaultProperty: string | null
  propertyName: (id?: string | null) => string
  hasEventAssignments: boolean
  refresh: () => Promise<void>
  signOut: () => Promise<void>
}

const Ctx = createContext<AuthCtx | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [access, setAccess] = useState<Access | null>(null)
  const [loading, setLoading] = useState(true)
  const qc = useQueryClient()
  const lastUser = useRef<string | null | undefined>(undefined)
  const [viewProp, setViewProp] = useState<string | null>(() => localStorage.getItem(VIEW_KEY))
  const setViewProperty = useCallback((id: string | null) => {
    setViewProp(id)
    if (id) localStorage.setItem(VIEW_KEY, id); else localStorage.removeItem(VIEW_KEY)
  }, [])

  const load = useCallback(async (s: Session | null) => {
    if (!s) { setAccess(null); return }
    try { setAccess(await rpc<Access>('my_access')) } catch { setAccess(null) }
  }, [])

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      lastUser.current = data.session?.user?.id ?? null
      setSession(data.session)
      await load(data.session)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      // A different person (or nobody) is now signed in: drop everything the last one loaded,
      // so no counts or lists of theirs show before the new person's data arrives.
      const uid = s?.user?.id ?? null
      if (uid !== lastUser.current) { lastUser.current = uid; qc.clear() }
      setSession(s)
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        setTimeout(() => { void load(s) }, 0) // avoid calling Supabase inside the callback
      }
    })
    return () => sub.subscription.unsubscribe()
  }, [load, qc])

  const value = useMemo<AuthCtx>(() => {
    const perms = new Set(access?.permissions ?? [])
    const isSA = !!access?.is_super_admin
    const evPerms = new Map<string, Set<string>>()
    for (const p of access?.event_permissions ?? []) {
      if (!evPerms.has(p.event_id)) evPerms.set(p.event_id, new Set())
      evPerms.get(p.event_id)!.add(p.permission)
    }
    const can = (m: Module, a: Action = 'view') => isSA || perms.has(`${m}.${a}`)
    const properties = access?.properties ?? []
    const scopeIds = new Set(properties.map((p) => p.id))
    const groupIds = new Set(properties.filter((p) => p.kind === 'group').map((p) => p.id))
    const multi = properties.length > 1
    const viewProperty = multi && viewProp && scopeIds.has(viewProp) ? viewProp : null
    const home = access?.property ?? null
    // Mirrors public._has_event_permission (the database is the real gatekeeper)
    const canEvent: AuthCtx['canEvent'] = (ev, perm) => {
      if (isSA) return true
      const uid = access?.user?.id
      const mod = eventModule(ev.kind)
      const inScope = !ev.property_id || scopeIds.has(ev.property_id)
      const groupView = perm === 'view' && !!ev.property_id && groupIds.has(ev.property_id)
      const modCan = (a: Action) => can(mod, a) || can('events', a)
      if (ev.coordinator_id && ev.coordinator_id === uid &&
          ['view', 'manage', 'manage_participants', 'manage_sponsors', 'submit_expenses', 'record_income', 'view_finance'].includes(perm)) return true
      if (inScope || groupView) switch (perm) {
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
      property: home,
      properties,
      multiProperty: multi,
      viewProperty,
      setViewProperty,
      defaultProperty: viewProperty ?? home?.id ?? null,
      propertyName: (id) => properties.find((p) => p.id === id)?.name ?? (id && id === home?.id ? home.name : ''),
      // Read the live session: right after sign-in, `session` in this closure is still the old (null) one.
      refresh: async () => {
        const { data } = await supabase.auth.getSession()
        setSession(data.session)
        await load(data.session)
      },
      signOut: async () => { await supabase.auth.signOut(); setAccess(null) },
    }
  }, [session, loading, access, load, viewProp, setViewProperty])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth() {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth outside AuthProvider')
  return c
}
