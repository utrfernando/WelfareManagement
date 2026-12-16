import { useState } from 'react'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth'
import { exportExcel, exportPdf } from '@/lib/export'
import { Button, Card, DataTable, Dropdown, EmptyState, Notice, PageHeader, Tabs, TabsList, TabsTrigger } from '@/components/ui'
import { TransactionDetail, txnColumns, useTransactions, type Txn } from '@/components/finance'
import { errMsg, fmtDate } from '@/lib/utils'

export default function Approvals() {
  const { staff, can, isSuperAdmin } = useAuth()
  const q = useTransactions()
  const [tab, setTab] = useState('review')
  const [open, setOpen] = useState<Txn | null>(null)
  const all = q.data ?? []
  // The Super Admin may act on their own entries too
  const notMine = (id: string | null | undefined) => isSuperAdmin || id !== staff?.id
  const lists: Record<string, Txn[]> = {
    review: all.filter((t) => t.kind === 'expense' && t.status === 'pending' && notMine(t.by)),
    approve: all.filter((t) => t.kind === 'expense' && t.status === 'reviewed' && notMine(t.by) && notMine(t.reviewed_by)),
    income: all.filter((t) => t.kind === 'income' && t.status === 'pending' && notMine(t.by)),
    decided: all.filter((t) => ['approved', 'rejected'].includes(t.status) && (t.reviewed_by === staff?.id || t.approved_by === staff?.id)),
    history: all.filter((t) => t.kind === 'expense'),
  }
  async function exportRegister(kind: 'pdf' | 'xlsx') {
    try {
      const rows = lists.history!.map((t) => ({ txn_no: t.txn_no, date: fmtDate(t.date), event: t.events?.name ?? 'General', category: t.transaction_categories?.name, description: t.description,
        submitted: t.submitter?.full_name, status: t.status, remarks: t.remarks ?? '', amount: t.amount }))
      const columns = [{ header: 'Txn', key: 'txn_no' }, { header: 'Date', key: 'date' }, { header: 'Event', key: 'event', width: 22 }, { header: 'Category', key: 'category', width: 20 },
        { header: 'Description', key: 'description', width: 30 }, { header: 'Submitted by', key: 'submitted' }, { header: 'Status', key: 'status' }, { header: 'Remarks', key: 'remarks', width: 24 }, { header: 'Amount', key: 'amount', money: true }]
      const opts = { module: 'expense_approvals', title: 'Expense approvals register', sections: [{ heading: 'Expenses', columns, rows }] }
      if (kind === 'pdf') await exportPdf({ ...opts, landscape: true }); else await exportExcel(opts)
    } catch (e) { toast.error(errMsg(e)) }
  }
  return (
    <div>
      <PageHeader title="Approvals" description="Two-step control: a finance reviewer checks each expense, then a different person approves it. Nobody can decide their own submission."
        actions={can('expense_approvals', 'export') && <Dropdown trigger={<Button variant="outline"><Download />Register</Button>} items={[{ label: 'PDF', onSelect: () => exportRegister('pdf') }, { label: 'Excel', onSelect: () => exportRegister('xlsx') }]} />} />
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="review">To review ({lists.review!.length})</TabsTrigger>
          <TabsTrigger value="approve">To approve ({lists.approve!.length})</TabsTrigger>
          <TabsTrigger value="income">Income to approve ({lists.income!.length})</TabsTrigger>
          <TabsTrigger value="decided">Decided by me</TabsTrigger>
          <TabsTrigger value="history">All expenses</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === 'review' && !can('financial_management', 'approve') && <div className="mb-3"><Notice>You can see these but only users with <b>Financial Management → Approve</b> (or event-level review rights) can review them.</Notice></div>}
      <Card>
        <DataTable rows={lists[tab]} columns={txnColumns({ showEvent: true })} loading={q.isLoading} error={q.error} rowKey={(t) => t.id} onRowClick={setOpen}
          search={(t) => `${t.txn_no} ${t.description} ${t.events?.name ?? ''} ${t.submitter?.full_name ?? ''}`}
          empty={<EmptyState title="Nothing waiting" description="You're all caught up." />} />
      </Card>
      {open && <TransactionDetail txn={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
