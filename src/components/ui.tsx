/* Shared UI primitives in the shadcn/ui style (Radix + Tailwind + cva). */
import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import * as TabsPrimitive from '@radix-ui/react-tabs'
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu'
import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, ChevronsUpDown, ChevronUp, Inbox, Info, Loader2, Search, X } from 'lucide-react'
import { cn, initials, titleCase } from '@/lib/utils'

/* ---------------- Button ---------------- */
const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-semibold transition-colors duration-150 disabled:pointer-events-none disabled:opacity-40 [&_svg]:size-4 [&_svg]:shrink-0 cursor-pointer',
  {
    variants: {
      variant: {
        default: 'bg-brand-700 text-white hover:bg-brand-800',
        gold: 'bg-gold-400 text-ink hover:bg-gold-300',
        secondary: 'bg-brand-100 text-brand-900 hover:bg-brand-200',
        outline: 'border-[1.5px] border-ink/15 bg-white text-ink hover:border-ink',
        ghost: 'text-ink hover:bg-ink/[0.06]',
        destructive: 'bg-red-600 text-white hover:bg-red-700',
        link: 'h-auto px-0 text-brand-700 underline underline-offset-4 decoration-2 decoration-brand-200 hover:decoration-brand-700',
      },
      size: { default: 'h-10 px-5', sm: 'h-8 px-3.5 text-xs', lg: 'h-12 px-7 text-base', icon: 'h-10 w-10' },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean; loading?: boolean
}
export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild, loading, children, disabled, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button'
    return (
      <Comp ref={ref} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} {...props}>
        {asChild ? children : <>{loading && <Loader2 className="animate-spin" />}{children}</>}
      </Comp>
    )
  },
)
Button.displayName = 'Button'

/* ---------------- Inputs ---------------- */
const inputCls = 'flex h-10 w-full rounded-xl border-[1.5px] border-ink/12 bg-white px-3.5 py-1 text-sm text-ink transition-colors placeholder:text-stone-400 hover:border-ink/25 focus-visible:border-brand-600 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-paper disabled:text-stone-500 file:mr-3 file:rounded-full file:border-0 file:bg-ink file:px-3 file:py-1 file:text-xs file:font-semibold file:text-white'
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => <input ref={ref} className={cn(inputCls, className)} {...props} />,
)
Input.displayName = 'Input'
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, ...props }, ref) => <textarea ref={ref} className={cn(inputCls, 'h-auto min-h-20 py-2', className)} {...props} />,
)
Textarea.displayName = 'Textarea'
export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <select ref={ref} className={cn(inputCls, 'select-chevron cursor-pointer pr-9', className)} {...props}>{children}</select>
  ),
)
Select.displayName = 'Select'
export function Label({ className, ...p }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return <label className={cn('text-[13px] font-semibold text-ink', className)} {...p} />
}
export function Field({ label, hint, required, children, className }: { label: string; hint?: string; required?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label>{label}{required && <span className="text-red-600"> *</span>}</Label>
      {children}
      {hint && <p className="text-xs leading-relaxed text-stone-500">{hint}</p>}
    </div>
  )
}
export function Checkbox({ label, ...p }: React.InputHTMLAttributes<HTMLInputElement> & { label?: React.ReactNode }) {
  return (
    <label className="inline-flex items-center gap-2 text-sm cursor-pointer select-none">
      <input type="checkbox" className="size-4 cursor-pointer rounded border-stone-300 accent-brand-700" {...p} />
      {label}
    </label>
  )
}

/* ---------------- Card ---------------- */
export function Card({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('rounded-[20px] border border-ink/[0.07] bg-white', className)} {...p} />
}
export function CardHeader({ title, description, action, className }: { title: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-start justify-between gap-4 px-6 pt-5 pb-4', className)}>
      <div className="min-w-0"><h3 className="text-base font-bold tracking-tight text-ink">{title}</h3>{description && <p className="mt-0.5 text-[13px] text-stone-500">{description}</p>}</div>
      {action}
    </div>
  )
}
export function CardBody({ className, ...p }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-6', className)} {...p} />
}

/* ---------------- Badge ---------------- */
const badgeVariants = cva('inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-semibold whitespace-nowrap', {
  variants: {
    tone: {
      neutral: 'bg-ink/[0.06] text-stone-700', green: 'bg-brand-100 text-brand-800', gold: 'bg-gold-200 text-gold-700',
      red: 'bg-red-100 text-red-700', blue: 'bg-sky-100 text-sky-800', amber: 'bg-amber-100 text-amber-800', purple: 'bg-violet-100 text-violet-800',
    },
  },
  defaultVariants: { tone: 'neutral' },
})
export function Badge({ tone, className, ...p }: React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...p} />
}
const STATUS_TONES: Record<string, VariantProps<typeof badgeVariants>['tone']> = {
  active: 'green', approved: 'green', verified: 'green', paid: 'green', completed: 'green', delivered: 'green', confirmed: 'green', ongoing: 'blue',
  pending: 'amber', reviewed: 'blue', pending_verification: 'amber', unpaid: 'amber', planning: 'neutral', upcoming: 'blue', draft: 'neutral',
  processing: 'blue', ready_for_collection: 'purple', scheduled: 'blue', registered: 'neutral', open: 'blue', in_progress: 'blue',
  rejected: 'red', cancelled: 'red', inactive: 'red', withdrawn: 'neutral', suspended: 'red', superseded: 'neutral', archived: 'neutral',
  refunded: 'purple', partially_refunded: 'purple', recorded: 'neutral', not_required: 'neutral', waived: 'neutral', participated: 'green',
}
export function StatusBadge({ status }: { status?: string | null }) {
  if (!status) return null
  const tone = STATUS_TONES[status] ?? 'neutral'
  const dot = { neutral: 'bg-stone-400', green: 'bg-brand-500', gold: 'bg-gold-500', red: 'bg-red-500', blue: 'bg-sky-500', amber: 'bg-amber-500', purple: 'bg-violet-500' }[tone ?? 'neutral']
  return <Badge tone={tone}><span className={cn('size-1.5 rounded-full', dot)} />{titleCase(status)}</Badge>
}

/* ---------------- Feedback ---------------- */
export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-5 animate-spin text-brand-700', className)} />
}
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-xl bg-ink/[0.06]', className)} />
}
export function LoadingBlock({ rows = 4 }: { rows?: number }) {
  return <div className="space-y-3 p-5">{Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-9 w-full" />)}</div>
}
export function EmptyState({ icon: Icon = Inbox, title, description, action }: { icon?: React.ComponentType<{ className?: string }>; title: string; description?: string; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
      <div className="mb-2 flex size-14 items-center justify-center rounded-full bg-gold-300 text-ink"><Icon className="size-6" /></div>
      <p className="text-base font-bold text-ink">{title}</p>
      {description && <p className="max-w-sm text-sm text-stone-500">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  )
}
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="m-5 flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
      <AlertTriangle className="size-5 shrink-0" />
      <div className="flex-1">{error instanceof Error ? error.message : 'Something went wrong.'}</div>
      {onRetry && <Button size="sm" variant="outline" onClick={onRetry}>Retry</Button>}
    </div>
  )
}
export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warn'; children: React.ReactNode }) {
  return (
    <div className={cn('flex gap-3 rounded-2xl px-4 py-3.5 text-sm leading-relaxed', tone === 'warn' ? 'bg-gold-100 text-ink' : 'bg-brand-50 text-brand-950')}>
      {tone === 'warn' ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-gold-700" /> : <Info className="mt-0.5 size-4 shrink-0 text-brand-700" />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

/* ---------------- Layout bits ---------------- */
export function PageHeader({ title, description, actions, back }: { title: React.ReactNode; description?: React.ReactNode; actions?: React.ReactNode; back?: React.ReactNode }) {
  return (
    <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {back}
        <h1 className="font-display text-[34px] leading-[1.02] font-extrabold text-ink sm:text-[44px]">{title}</h1>
        {description && <div className="mt-3 max-w-3xl text-[15px] leading-relaxed text-stone-600">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div>}
    </div>
  )
}
export function StatCard({ label, value, hint, icon: Icon, tone = 'green' }: { label: string; value: React.ReactNode; hint?: React.ReactNode; icon?: React.ComponentType<{ className?: string }>; tone?: 'green' | 'gold' | 'red' | 'blue' }) {
  const dot = { green: 'bg-brand-500', gold: 'bg-gold-400', red: 'bg-red-500', blue: 'bg-sky-500' }[tone]
  return (
    <Card className="print-keep flex h-full flex-col justify-between p-6 transition-colors hover:border-ink/20 print:p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-[13px] font-semibold text-stone-600"><span className={cn('size-2 rounded-full', dot)} />{label}</p>
        {Icon && <Icon className="size-[18px] text-stone-400" />}
      </div>
      <div className="mt-5">
        <p className="num truncate font-display text-[30px] leading-none font-extrabold text-ink">{value}</p>
        {hint && <p className="mt-2.5 text-xs leading-snug text-stone-500">{hint}</p>}
      </div>
    </Card>
  )
}
export function Avatar({ name, url, size = 36, className }: { name?: string | null; url?: string | null; size?: number; className?: string }) {
  return url ? (
    <img src={url} alt={name ?? ''} width={size} height={size} className={cn('shrink-0 rounded-full object-cover', className)} style={{ width: size, height: size }} />
  ) : (
    <div className={cn('flex shrink-0 items-center justify-center rounded-full bg-gold-300 font-bold text-ink', className)}
      style={{ width: size, height: size, fontSize: size * 0.38 }}>{initials(name)}</div>
  )
}
export function DescList({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k}><dt className="text-xs font-semibold text-stone-500">{k}</dt><dd className="mt-0.5 text-sm text-ink">{v ?? '—'}</dd></div>
      ))}
    </dl>
  )
}

/* ---------------- Dialog ---------------- */
export function Dialog({ open, onOpenChange, title, description, children, footer, wide }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-ink/60 data-[state=open]:animate-fade-in" />
        <DialogPrimitive.Content className={cn('fixed left-1/2 top-1/2 z-50 flex max-h-[92vh] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[24px] bg-white data-[state=open]:animate-pop-in', wide ? 'max-w-3xl' : 'max-w-lg')}>
          <div className="flex items-start justify-between gap-4 px-7 pt-6 pb-2">
            <div className="min-w-0">
              <DialogPrimitive.Title className="font-display text-2xl leading-tight font-extrabold text-ink">{title}</DialogPrimitive.Title>
              {description ? <DialogPrimitive.Description className="mt-1.5 text-sm leading-relaxed text-stone-500">{description}</DialogPrimitive.Description>
                : <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>}
            </div>
            <DialogPrimitive.Close className="-mr-2 flex size-9 shrink-0 items-center justify-center rounded-full bg-ink/[0.05] text-ink transition-colors hover:bg-ink hover:text-white cursor-pointer" aria-label="Close"><X className="size-4" /></DialogPrimitive.Close>
          </div>
          <div className="overflow-y-auto px-7 py-5 scrollbar-thin">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-2 px-7 pt-2 pb-6">{footer}</div>}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/** Promise-based confirmation dialog: `if (await confirm({...})) ...` */
type ConfirmOpts = { title: string; description?: string; confirmLabel?: string; destructive?: boolean; requireText?: string; withRemarks?: boolean }
const ConfirmCtx = React.createContext<(o: ConfirmOpts) => Promise<false | { remarks: string }>>(async () => false)
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<(ConfirmOpts & { resolve: (v: false | { remarks: string }) => void }) | null>(null)
  const [text, setText] = React.useState('')
  const [remarks, setRemarks] = React.useState('')
  const confirm = React.useCallback((o: ConfirmOpts) => new Promise<false | { remarks: string }>((resolve) => { setText(''); setRemarks(''); setState({ ...o, resolve }) }), [])
  const close = (v: false | { remarks: string }) => { state?.resolve(v); setState(null) }
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      <Dialog open={!!state} onOpenChange={(o) => !o && close(false)} title={state?.title ?? ''} description={state?.description}
        footer={<>
          <Button variant="outline" onClick={() => close(false)}>Cancel</Button>
          <Button variant={state?.destructive ? 'destructive' : 'default'}
            disabled={(!!state?.requireText && text !== state.requireText) || (!!state?.withRemarks && state.destructive && !remarks.trim())}
            onClick={() => close({ remarks })}>{state?.confirmLabel ?? 'Confirm'}</Button>
        </>}>
        <div className="space-y-3">
          {state?.withRemarks && <Field label="Remarks" required={state.destructive}><Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>}
          {state?.requireText && <Field label={`Type "${state.requireText}" to confirm`}><Input value={text} onChange={(e) => setText(e.target.value)} /></Field>}
          {!state?.withRemarks && !state?.requireText && <p className="text-sm text-stone-600">Are you sure?</p>}
        </div>
      </Dialog>
    </ConfirmCtx.Provider>
  )
}
export const useConfirm = () => React.useContext(ConfirmCtx)

/* ---------------- Tabs ---------------- */
export const Tabs = TabsPrimitive.Root
export function TabsList({ className, ...p }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className={cn('mb-6 flex w-fit max-w-full gap-1.5 overflow-x-auto no-scrollbar', className)} {...p} />
}
export function TabsTrigger({ className, ...p }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return <TabsPrimitive.Trigger className={cn('whitespace-nowrap rounded-full border-[1.5px] border-ink/10 bg-white px-4 py-1.5 text-[13px] font-semibold text-stone-600 transition-colors hover:border-ink/30 hover:text-ink data-[state=active]:border-ink data-[state=active]:bg-ink data-[state=active]:text-white cursor-pointer', className)} {...p} />
}
export const TabsContent = TabsPrimitive.Content

/* ---------------- Dropdown ---------------- */
export function Dropdown({ trigger, items, align = 'end' }: { trigger: React.ReactNode; align?: 'start' | 'end'; items: ({ label: React.ReactNode; onSelect: () => void; danger?: boolean; hidden?: boolean } | 'sep')[] }) {
  return (
    <DropdownPrimitive.Root>
      <DropdownPrimitive.Trigger asChild>{trigger}</DropdownPrimitive.Trigger>
      <DropdownPrimitive.Portal>
        <DropdownPrimitive.Content align={align} sideOffset={6} className="z-50 min-w-52 rounded-2xl border border-ink/10 bg-white p-1.5 shadow-[0_16px_40px_-12px_rgb(0_0_0/0.25)] data-[state=open]:animate-fade-in">
          {items.filter((i) => i === 'sep' || !i.hidden).map((i, idx) => i === 'sep'
            ? <DropdownPrimitive.Separator key={idx} className="my-1 h-px bg-stone-100" />
            : <DropdownPrimitive.Item key={idx} onSelect={i.onSelect}
                className={cn('flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium outline-none data-[highlighted]:bg-paper [&_svg]:size-4 [&_svg]:text-stone-500', i.danger && 'text-red-600 [&_svg]:text-red-500 data-[highlighted]:bg-red-50')}>{i.label}</DropdownPrimitive.Item>)}
        </DropdownPrimitive.Content>
      </DropdownPrimitive.Portal>
    </DropdownPrimitive.Root>
  )
}

/* ---------------- DataTable ---------------- */
export type Column<T> = {
  key: string; header: React.ReactNode; cell: (row: T) => React.ReactNode
  sortValue?: (row: T) => string | number | null; className?: string; hideOnMobile?: boolean
}
export function DataTable<T>({ rows, columns, loading, error, onRetry, rowKey, search, searchPlaceholder = 'Search…', toolbar, empty, onRowClick, pageSize = 25 }: {
  rows: T[] | undefined; columns: Column<T>[]; loading?: boolean; error?: unknown; onRetry?: () => void; rowKey: (r: T) => string
  search?: (r: T) => string; searchPlaceholder?: string; toolbar?: React.ReactNode; empty?: React.ReactNode; onRowClick?: (r: T) => void; pageSize?: number
}) {
  const [q, setQ] = React.useState('')
  const [sort, setSort] = React.useState<{ key: string; dir: 1 | -1 } | null>(null)
  const [page, setPage] = React.useState(0)
  const filtered = React.useMemo(() => {
    let r = rows ?? []
    if (q && search) { const n = q.toLowerCase(); r = r.filter((x) => search(x).toLowerCase().includes(n)) }
    if (sort) {
      const col = columns.find((c) => c.key === sort.key)
      if (col?.sortValue) r = [...r].sort((a, b) => { const va = col.sortValue!(a) ?? '', vb = col.sortValue!(b) ?? ''; return (va < vb ? -1 : va > vb ? 1 : 0) * sort.dir })
    }
    return r
  }, [rows, q, search, sort, columns])
  React.useEffect(() => setPage(0), [q, rows])
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const visible = filtered.slice(page * pageSize, page * pageSize + pageSize)
  return (
    <div>
      {(search || toolbar) && (
        <div className="flex flex-col gap-2 px-4 pt-4 pb-3 sm:flex-row sm:items-center">
          {search && (
            <div className="relative sm:w-72">
              <Search className="pointer-events-none absolute left-3.5 top-3 size-4 text-stone-500" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={searchPlaceholder} className="rounded-full border-transparent bg-paper pl-10 hover:border-ink/15" aria-label="Search" />
              {q && <button onClick={() => setQ('')} className="absolute right-2 top-2 rounded-full p-1 text-stone-500 hover:bg-ink/10 hover:text-ink cursor-pointer" aria-label="Clear search"><X className="size-4" /></button>}
            </div>
          )}
          <div className="flex flex-1 flex-wrap items-center gap-2 sm:justify-end">{toolbar}</div>
        </div>
      )}
      {error ? <ErrorState error={error} onRetry={onRetry} /> : loading ? <LoadingBlock /> : filtered.length === 0 ? (empty ?? <EmptyState title="Nothing here yet" />) : (
        <div className="overflow-x-auto scrollbar-thin">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b-[1.5px] border-ink/10 text-left text-xs font-semibold text-stone-500">
                {columns.map((c) => (
                  <th key={c.key} className={cn('px-4 py-3 font-semibold', c.hideOnMobile && 'hidden md:table-cell', c.className)}>
                    {c.sortValue ? (
                      <button className="group inline-flex items-center gap-1 hover:text-ink cursor-pointer" onClick={() => setSort((s) => s?.key === c.key ? { key: c.key, dir: s.dir === 1 ? -1 : 1 } : { key: c.key, dir: 1 })}>
                        {c.header}{sort?.key === c.key ? (sort.dir === 1 ? <ChevronUp className="size-3.5 text-ink" /> : <ChevronDown className="size-3.5 text-ink" />) : <ChevronsUpDown className="size-3 opacity-0 transition-opacity group-hover:opacity-60" />}
                      </button>
                    ) : c.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => (
                <tr key={rowKey(r)} onClick={onRowClick ? () => onRowClick(r) : undefined}
                  className={cn('border-b border-ink/[0.06] transition-colors last:border-0 hover:bg-paper/70', onRowClick && 'cursor-pointer hover:bg-gold-50')}>
                  {columns.map((c) => <td key={c.key} className={cn('px-4 py-3.5 align-middle', c.hideOnMobile && 'hidden md:table-cell', c.className)}>{c.cell(r)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-between border-t border-ink/[0.06] px-4 py-3 text-[13px] text-stone-500">
          <span>Showing <b className="font-semibold text-ink">{page * pageSize + 1}–{Math.min(filtered.length, (page + 1) * pageSize)}</b> of {filtered.length}</span>
          <div className="flex items-center gap-1.5">
            <Button size="icon" variant="outline" className="size-8" disabled={page === 0} onClick={() => setPage((p) => p - 1)} aria-label="Previous page"><ChevronLeft /></Button>
            <span className="min-w-14 text-center">{page + 1} / {pages}</span>
            <Button size="icon" variant="outline" className="size-8" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)} aria-label="Next page"><ChevronRight /></Button>
          </div>
        </div>
      )}
    </div>
  )
}
