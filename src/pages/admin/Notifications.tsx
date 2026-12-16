import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Bell, CheckCheck } from 'lucide-react'
import { rpc, supabase, unwrap } from '@/lib/supabase'
import { useAction } from '@/lib/hooks'
import { Badge, Button, Card, EmptyState, LoadingBlock, PageHeader } from '@/components/ui'
import { fmtDateTime } from '@/lib/utils'

export default function Notifications() {
  const q = useQuery({ queryKey: ['notifications'], queryFn: async () => unwrap(await supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(200)) })
  const read = useAction((ids: string[] | null) => rpc('mark_notifications_read', { p_ids: ids }), { invalidate: [['notifications'], ['notif-unread']] })
  return (
    <div>
      <PageHeader title="Notifications" actions={<Button variant="outline" onClick={() => read.mutate(null)}><CheckCheck />Mark all read</Button>} />
      <Card>
        {q.isLoading ? <LoadingBlock /> : !q.data?.length ? <EmptyState icon={Bell} title="No notifications" /> : (
          <ul className="divide-y divide-stone-100">{q.data.map((n) => (
            <li key={n.id} className={n.read_at ? '' : 'bg-brand-50/60'}>
              <Link to={n.link ?? '#'} onClick={() => !n.read_at && read.mutate([n.id])} className="flex items-start gap-3 px-5 py-3 hover:bg-stone-50">
                {!n.read_at && <span className="mt-2 size-2 shrink-0 rounded-full bg-gold-500" />}
                <div className="min-w-0 flex-1"><p className="text-sm font-medium">{n.title}</p>{n.body && <p className="text-sm text-stone-600">{n.body}</p>}
                  <p className="mt-0.5 text-xs text-stone-400">{fmtDateTime(n.created_at)}</p></div>
                <Badge>{n.type}</Badge>
              </Link>
            </li>))}</ul>
        )}
      </Card>
    </div>
  )
}
