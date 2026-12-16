import { useMemo, useState } from 'react'
import { Input, Select } from '@/components/ui'
import { financialYear, isoDate, today } from '@/lib/utils'

export type Period = { from: string; to: string; label: string }

export function usePeriod(startMonth = 4) {
  const fy = financialYear(new Date(), startMonth)
  const [period, setPeriod] = useState<Period>({ from: fy.from, to: fy.to, label: fy.label })
  return [period, setPeriod] as const
}

export function PeriodFilter({ value, onChange, startMonth = 4 }: { value: Period; onChange: (p: Period) => void; startMonth?: number }) {
  const options = useMemo(() => {
    const now = new Date()
    const fys = [0, 1, 2, 3].map((n) => financialYear(new Date(now.getFullYear() - n, now.getMonth(), 1), startMonth))
    const m0 = new Date(now.getFullYear(), now.getMonth(), 1)
    return [
      ...fys.map((f) => ({ key: f.label, from: f.from, to: f.to })),
      { key: 'This month', from: isoDate(m0), to: today() },
      { key: 'Last 30 days', from: isoDate(new Date(Date.now() - 29 * 864e5)), to: today() },
      { key: `Calendar ${now.getFullYear()}`, from: `${now.getFullYear()}-01-01`, to: `${now.getFullYear()}-12-31` },
      { key: 'Custom', from: value.from, to: value.to },
    ]
  }, [startMonth, value.from, value.to])
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select className="w-auto" value={options.some((o) => o.key === value.label) ? value.label : 'Custom'} aria-label="Period"
        onChange={(e) => { const o = options.find((x) => x.key === e.target.value)!; onChange({ from: o.from, to: o.to, label: o.key }) }}>
        {options.map((o) => <option key={o.key}>{o.key}</option>)}
      </Select>
      <Input type="date" className="w-auto" value={value.from} aria-label="From date" onChange={(e) => onChange({ ...value, from: e.target.value, label: 'Custom' })} />
      <span className="text-sm text-stone-400">to</span>
      <Input type="date" className="w-auto" value={value.to} aria-label="To date" onChange={(e) => onChange({ ...value, to: e.target.value, label: 'Custom' })} />
    </div>
  )
}
