export const MODULES = [
  { key: 'dashboard', label: 'Dashboard' },
  { key: 'members', label: 'Welfare Members' },
  { key: 'committees', label: 'Annual Committees' },
  { key: 'events', label: 'Event Management (all events)' },
  { key: 'awurudu', label: 'Awurudu Uthsawaya' },
  { key: 'uga_battle', label: 'UGA Battle' },
  { key: 'financial_management', label: 'Financial Management' },
  { key: 'income_transactions', label: 'Income Transactions' },
  { key: 'expense_transactions', label: 'Expense Transactions' },
  { key: 'expense_approvals', label: 'Expense Approvals' },
  { key: 'sponsors', label: 'Sponsors' },
  { key: 'merchandise', label: 'Merchandise' },
  { key: 'orders', label: 'Orders' },
  { key: 'payments', label: 'Payments' },
  { key: 'inventory', label: 'Inventory' },
  { key: 'reports', label: 'Reports' },
  { key: 'user_management', label: 'User Management' },
  { key: 'system_settings', label: 'System Settings' },
  { key: 'audit_logs', label: 'Audit Logs' },
] as const

export const ACTIONS = ['view', 'create', 'edit', 'delete', 'approve', 'export'] as const
export type Module = (typeof MODULES)[number]['key']
export type Action = (typeof ACTIONS)[number]

/** What "approve" means per module, shown as a hint in the matrix. */
export const APPROVE_HINT: Partial<Record<Module, string>> = {
  financial_management: 'Review expenses (first check)',
  expense_approvals: 'Final approve / reject expenses',
  income_transactions: 'Approve income entries',
  payments: 'Verify bank transfers, refunds',
  committees: 'Activate / archive committee terms',
  members: 'Verify store customers as members',
}

export const EVENT_PERMISSIONS = [
  { key: 'view', label: 'View event' },
  { key: 'manage', label: 'Manage event (details, games, teams, results)' },
  { key: 'manage_participants', label: 'Manage participants' },
  { key: 'manage_sponsors', label: 'Manage sponsors' },
  { key: 'record_income', label: 'Record income' },
  { key: 'submit_expenses', label: 'Submit expenses' },
  { key: 'review_expenses', label: 'Review expenses' },
  { key: 'approve_expenses', label: 'Approve expenses' },
  { key: 'view_finance', label: 'View event financial reports' },
] as const
export type EventPermission = (typeof EVENT_PERMISSIONS)[number]['key']

export function eventModule(kind: string): Module {
  return kind === 'awurudu' ? 'awurudu' : kind === 'sports' ? 'uga_battle' : 'events'
}
