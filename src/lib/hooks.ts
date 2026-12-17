import { useQuery, useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { toast } from 'sonner'
import { supabase, unwrap } from './supabase'
import { errMsg } from './utils'
import { useAuth } from './auth'

/** Run a mutation, toast success/failure, and invalidate related queries. */
export function useAction<TArgs = void, TResult = unknown>(fn: (a: TArgs) => Promise<TResult>, opts: { success?: string; invalidate?: QueryKey[]; onDone?: (r: TResult) => void } = {}) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      if (opts.success) toast.success(opts.success)
      opts.invalidate?.forEach((k) => qc.invalidateQueries({ queryKey: k }))
      opts.onDone?.(r)
    },
    onError: (e) => toast.error(errMsg(e)),
  })
}

export type Lookup = { id: string; name: string }

export function useSettings() {
  return useQuery({
    queryKey: ['settings'],
    queryFn: async () => {
      const rows = unwrap(await supabase.from('system_settings').select('key,value,is_public'))
      return Object.fromEntries(rows.map((r) => [r.key, r.value])) as Record<string, unknown>
    },
    staleTime: 5 * 60_000,
  })
}

export function useOrgName() {
  const s = useSettings()
  return (s.data?.org_name as string | undefined) ?? 'UGA Arena'
}

export function useStaffList() {
  return useQuery({
    queryKey: ['staff-list'],
    queryFn: async () => unwrap(await supabase.from('users').select('id, full_name, username, status, system_role_id').order('full_name')),
  })
}

/** Events for pickers and filters; follows the header property switcher. */
export function useEventsList() {
  const { viewProperty } = useAuth()
  return useQuery({
    queryKey: ['events-list'],
    queryFn: async () => unwrap(await supabase.from('events').select('id, name, kind, status, start_date, coordinator_id, property_id').order('start_date', { ascending: false })),
    select: (rows) => (viewProperty ? rows.filter((e) => e.property_id === viewProperty) : rows),
  })
}

export function useCategories(type?: 'income' | 'expense') {
  return useQuery({
    queryKey: ['txn-categories', type],
    queryFn: async () => {
      let q = supabase.from('transaction_categories').select('*').order('name')
      if (type) q = q.eq('type', type)
      return unwrap(await q) as { id: string; type: string; name: string; ledger: string; is_active: boolean }[]
    },
  })
}
